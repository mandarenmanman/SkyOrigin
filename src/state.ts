import { validBook, type Freight } from './trade/model.ts'
import type { Decor } from './decor.ts'
import { safeId } from './ids.ts'
export { safeId }
import type { Wallet } from './jade/proof.ts'
import type { DutyState } from './duty/ledger.ts'
import type { Stall, Stamp } from './shop/model.ts'
import { settleFreight, validPlan, trial, type Dispatch, type City, type Plan } from './routes.ts'

export const resources = { wood: '木材', wheat: '小麦', flour: '面粉', bread: '面包' } as const
export type Resource = keyof typeof resources
export const roles = ['farmer', 'miller', 'baker'] as const
export type Role = (typeof roles)[number]
export const people = {
  farmer: { name: '艾米', job: '农人', place: 'field', line: '看麦穗沉下头，就知道该收了。' },
  miller: { name: '阿砚', job: '磨坊师', place: 'mill', line: '水车一转，我在桥那头就能听见。' },
  baker: { name: '桂婶', job: '面包师', place: 'oven', line: '今天的第一炉，给你留了边上最脆的那个。' },
}
export const kinds: Record<Decor, { name: string; cost: number }> = {
  peach: { name: '桃花树', cost: 3 },
  lantern: { name: '石灯笼', cost: 2 },
  pavilion: { name: '观云亭', cost: 6 },
  flowers: { name: '春日花圃', cost: 1 },
  loft: { name: '藏书阁楼', cost: 5 },
  red: { name: '红灯笼', cost: 2 },
  gallery: { name: '风景画廊', cost: 3 },
}
export interface Loft {
  id: string
  name: string
  slot: number
}
export const homeLoft = (): Loft => ({ id: 'home', name: '家园阁', slot: -1 })
export const roots = {
  ridge: { name: '云杉山脊', slot: 6, cost: 4, gift: '新开一处山地，每小时多收 1 份木材。' },
  lake: { name: '南湖浅滩', slot: 7, cost: 4, gift: '新开一处水岸，每次收获多得 2 捆小麦。' },
} as const
export type Root = keyof typeof roots
export function unlocked(s: Island, slot: number) {
  return Number.isInteger(slot) && slot >= 0 && (slot < 6 || s.roots.some((r) => roots[r].slot === slot))
}
export function room(s: Island) {
  return Object.keys(s.decor).length < 6 + s.roots.length
}
export interface Page {
  id: string
  title: string
  text: string
  published: boolean
  loft?: string
  inspiration?: string
  source?: {
    islandId: string
    owner: string
    article: string
    name: string
    seq: number
    at: number
    blurb: string
    withdrawn: boolean
  }
}
export interface Island {
  version: 1
  id: string
  name: string
  seconds: number
  stock: Record<Resource, number>
  harvestedAt: number
  repaired: boolean
  made: number
  milled: number
  work: Record<Role, boolean>
  decor: Partial<Record<number, Decor>>
  lofts: Loft[]
  roots: Root[]
  drySince: number | null
  roads: Plan[]
  dispatch: Dispatch | null
  delivered: Record<City, number>
  freight?: Freight
  wallet?: Wallet
  duty?: DutyState
  stall?: Stall
  stamps?: Record<string, Stamp>
  notes: Page[]
  prologue: number
  signature: string
  blessing: string
  draft: string
  log: string[]
  speed: 1 | 2 | 4
  music: boolean
  labels: boolean
  motion: boolean
  taken: boolean
  planted: boolean
}

export function fresh(): Island {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: '栖云岛',
    seconds: 0,
    stock: { wood: 12, wheat: 6, flour: 2, bread: 3 },
    harvestedAt: -1,
    repaired: false,
    made: 0,
    milled: 0,
    work: { farmer: true, miller: true, baker: true },
    decor: {},
    lofts: [homeLoft()],
    roots: [],
    drySince: null,
    roads: [],
    dispatch: null,
    delivered: { market: 0, canal: 0 },
    notes: [],
    prologue: 0,
    signature: '',
    blessing: '',
    draft: '',
    log: [],
    speed: 1,
    music: false,
    labels: true,
    motion: true,
    taken: false,
    planted: false,
  }
}
export const storageKey = 'skyorigin.home.pq1'
export function restore(raw: string | null): Island {
  if (!raw) return fresh()
  const s = JSON.parse(raw) as Island
  if (!s || s.version !== 1) throw new Error('无法读取存档')
  // Saves from the first single-island release have an implicit, permanent home library.
  if (s.lofts === undefined) s.lofts = [homeLoft()]
  if (s.roots === undefined) s.roots = []
  if (s.drySince === undefined) s.drySince = null
  if (s.roads === undefined) s.roads = []
  if (s.dispatch === undefined) s.dispatch = null
  if (s.delivered === undefined) s.delivered = { market: 0, canal: 0 }
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0
  if (
    !Array.isArray(s.roots) ||
    s.roots.some((r) => !Object.hasOwn(roots, r)) ||
    new Set(s.roots).size !== s.roots.length ||
    (s.drySince !== null && (!Number.isFinite(s.drySince) || s.drySince < 0 || s.drySince > s.seconds)) ||
    !Array.isArray(s.roads) ||
    !s.roads.every((k) => validPlan(k) && trial(k).today === 6) ||
    new Set(s.roads).size !== s.roads.length ||
    !count(s.delivered?.market) ||
    !count(s.delivered?.canal) ||
    (s.dispatch !== null &&
      (!s.roads.includes(s.dispatch.plan) ||
        !Number.isFinite(s.dispatch.start) ||
        s.dispatch.start < 0 ||
        s.dispatch.start > (s.drySince ?? s.seconds) ||
        !count(s.dispatch.baked) ||
        s.dispatch.baked >= 3)) ||
    !Array.isArray(s.lofts) ||
    !s.lofts.some((l) => l.id === 'home' && l.slot === -1) ||
    !s.lofts.every(
      (l) =>
        safeId(l.id) &&
        typeof l.name === 'string' &&
        l.name.length <= 12 &&
        (l.id === 'home' || (unlocked(s, l.slot) && s.decor?.[l.slot] === 'loft')),
    ) ||
    new Set(s.lofts.map((l) => l.id)).size !== s.lofts.length ||
    new Set(s.lofts.map((l) => l.slot)).size !== s.lofts.length ||
    typeof s.name !== 'string' ||
    !safeId(s.id) ||
    ![1, 2, 4].includes(s.speed) ||
    !count(s.prologue) ||
    s.prologue > 5 ||
    !Number.isFinite(s.seconds) ||
    s.seconds < 0 ||
    !Number.isFinite(s.harvestedAt) ||
    ![s.signature, s.blessing, s.draft].every((t) => typeof t === 'string') ||
    !Array.isArray(s.notes) ||
    (s.freight !== undefined && !validBook(s.freight)) ||
    (s.wallet !== undefined && (!s.wallet || typeof s.wallet !== 'object' || Array.isArray(s.wallet))) ||
    !s.notes.every(
      (p) =>
        p &&
        safeId(p.id) &&
        [p.title, p.text].every((t) => typeof t === 'string') &&
        typeof p.published === 'boolean' &&
        (p.inspiration === undefined || safeId(p.inspiration)) &&
        s.lofts.some((l) => l.id === (p.loft ?? 'home')) &&
        (p.source === undefined ||
          (safeId(p.source.islandId) &&
            safeId(p.source.article) &&
            safeId(p.source.owner) &&
            typeof p.source.name === 'string' &&
            typeof p.source.blurb === 'string' &&
            count(p.source.seq) &&
            count(p.source.at) &&
            typeof p.source.withdrawn === 'boolean')),
    ) ||
    new Set(s.notes.map((p) => p.id)).size !== s.notes.length ||
    !Array.isArray(s.log) ||
    !s.log.every((t) => typeof t === 'string') ||
    !s.decor ||
    !Object.entries(s.decor).every(
      ([slot, kind]) =>
        /^[0-7]$/.test(slot) &&
        unlocked(s, +slot) &&
        kind &&
        Object.hasOwn(kinds, kind) &&
        (kind !== 'loft' || s.lofts.some((l) => l.slot === +slot)),
    ) ||
    !roles.every((r) => typeof s.work?.[r] === 'boolean') ||
    !Object.keys(resources).every((r) => count(s.stock?.[r as Resource])) ||
    Object.keys(s.stock).some((r) => !Object.hasOwn(resources, r))
  )
    throw new Error('无法读取存档')
  return s
}
const dayLength = 1440
export function clock(s: Pick<Island, 'seconds'>) {
  const m = Math.floor(s.seconds) + 8 * 60
  const hour = Math.floor(m / 60) % 24,
    day = 1 + Math.floor(m / dayLength)
  return {
    hour,
    day,
    minutes: m % dayLength,
    time: [hour, m % 60].map((n) => String(n).padStart(2, '0')).join(':'),
  }
}
export function log(s: Island, text: string) {
  const { day, time } = clock(s)
  s.log.unshift('第 ' + day + ' 日  ' + time + '　' + text)
  s.log.length = Math.min(s.log.length, 30)
}
export const growTime = 55
export function untilRipe(s: Island) {
  return s.harvestedAt < 0 ? 0 : Math.max(0, s.harvestedAt + growTime - (s.drySince ?? s.seconds))
}
export function expand(s: Island, r: Root) {
  if (!Object.hasOwn(roots, r) || s.roots.includes(r) || s.stock.wood < roots[r].cost) return false
  s.stock.wood -= roots[r].cost
  s.roots.push(r)
  log(s, '世界树的根系延伸到了' + roots[r].name + '。')
  return true
}
export function canal(s: Island, repair: boolean) {
  if (!repair && s.drySince === null) {
    s.drySince = s.seconds
    log(s, '水渠断流，麦田和水磨坊暂停作业。')
    return true
  }
  if (!repair || s.drySince === null || s.stock.wood < 1) return false
  const delay = s.seconds - s.drySince
  if (s.harvestedAt >= 0) s.harvestedAt += delay
  if (s.dispatch) s.dispatch.start += delay
  s.drySince = null
  s.stock.wood--
  log(s, '用 1 份木材修好了水渠，溪水重新流进麦田。')
  return true
}
export type Job = 'field' | 'repair' | 'mill' | 'oven' | 'gather'
export function perform(s: Island, job: Job) {
  const v = s.stock
  switch (job) {
    case 'field': {
      if (s.drySince !== null || untilRipe(s) > 0) return false
      const yieldCount = s.roots.includes('lake') ? 8 : 6
      v.wheat += yieldCount
      s.harvestedAt = s.seconds
      log(s, '艾米收下了 ' + yieldCount + ' 捆小麦。')
      break
    }
    case 'repair':
      if (v.wood < 4 || s.repaired) return false
      v.wood -= 4
      s.repaired = true
      log(s, '阿砚修好了水磨坊的轮轴。')
      break
    case 'mill':
      if (!s.repaired || s.drySince !== null || v.wheat < 2) return false
      v.wheat -= 2
      v.flour += 1
      s.milled++
      log(s, '阿砚磨出了 1 袋面粉。')
      break
    case 'oven':
      if (v.flour < 1 || v.wood < 1) return false
      v.flour--
      v.wood--
      v.bread += 2
      s.made += 2
      log(s, '桂婶烤好了 2 个面包。')
      break
    case 'gather': {
      const timber = s.roots.includes('ridge') ? 4 : 3
      v.wood += timber
      log(s, '码头送来了 ' + timber + ' 份木材。')
      break
    }
    default:
      return false
  }
  return true
}
// One simulation second equals one minute. Confirmed shifts call these same rules on a copy.
export function advance(s: Island, seconds: number) {
  const end = s.seconds + seconds
  for (let t = Math.floor(s.seconds) + 1; t <= end; t++) {
    s.seconds = t
    if (t % 60 === 0) {
      perform(s, 'gather')
      if (s.drySince !== null && (s.work.farmer || s.work.miller)) {
        s.stock.wood++
        log(s, '缺水停工，居民改去拾柴，带回 1 份木材。')
      }
    }
    const bread = settleFreight(s)
    if (bread) log(s, '运粮队送来的小麦烤成了 ' + bread + ' 个面包。')
    if (s.work.farmer && s.harvestedAt >= 0 && t - s.harvestedAt >= growTime + 20) perform(s, 'field')
    if (s.work.miller && s.milled > 0 && t % 36 === 0 && s.stock.flour < 12) perform(s, 'mill')
    if (s.work.baker && s.made > 0 && t % 48 === 0 && s.stock.bread + 2 <= 36 && s.stock.wood >= 3)
      perform(s, 'oven')
  }
  s.seconds = end
}
export function place(s: Island, kind: Decor, slot: number, from?: number) {
  if (!Object.hasOwn(kinds, kind) || !unlocked(s, slot) || s.decor[slot]) return false
  if (from !== undefined) {
    if (s.decor[from] !== kind) return false
    if (kind === 'loft') {
      const loft = s.lofts.find((l) => l.slot === from)
      if (!loft) return false
      loft.slot = slot
    }
    delete s.decor[from]
  } else {
    if (s.stock.wood < kinds[kind].cost) return false
    s.stock.wood -= kinds[kind].cost
    if (kind === 'loft') {
      const names = ['听溪阁', '松风阁', '揽月阁', '拾光阁', '归雁阁', '云水阁', '望山阁', '临渊阁']
      const name = names.find((n) => !s.lofts.some((l) => l.name === n))!
      s.lofts.push({ id: crypto.randomUUID(), name, slot })
    }
  }
  s.decor[slot] = kind
  s.planted = true
  log(s, (from !== undefined ? '迁移了' : '安置了') + kinds[kind].name + '。')
  return true
}
export function remove(s: Island, slot: number, destination?: string) {
  const kind = s.decor[slot]
  if (!kind) return false
  if (kind === 'loft') {
    const loft = s.lofts.find((l) => l.slot === slot)
    if (!loft || loft.id === 'home') return false
    const books = pages(s, false, loft.id)
    if (books.length && !destination) return false
    if (destination && !s.lofts.some((l) => l.id === destination && l.id !== loft.id)) return false
    for (const p of books) p.loft = destination
    s.lofts = s.lofts.filter((l) => l !== loft)
  }
  delete s.decor[slot]
  s.stock.wood += kinds[kind].cost
  log(s, '收起了' + kinds[kind].name + '，木材已归还。')
  return true
}
export function pages(s: Island, guest: boolean, loft?: string) {
  return s.notes.filter((p) => (!guest || p.published === true) && (!loft || (p.loft ?? 'home') === loft))
}
export function objective(s: Island) {
  return [
    { done: s.harvestedAt >= 0, text: '收割成熟的小麦', target: 'field' },
    { done: s.repaired, text: '修复水磨坊', target: 'mill' },
    { done: s.milled > 0, text: '研磨第一袋面粉', target: 'mill' },
    { done: s.made > 0, text: '烤一炉面包', target: 'oven' },
    { done: s.planted, text: '给小岛添一处景', target: 'build' },
    { done: s.taken, text: '拍一张岛屿明信片', target: 'camera' },
    { done: s.prologue === 5, text: '翻开往事《两只碗》', target: 'story' },
    { done: s.notes.length > 0, text: '在藏书楼写一页', target: 'write' },
  ]
}
export function storyStep(s: Island, step: number, text = '') {
  if (step !== s.prologue || step < 0 || step >= 5) return false
  if (step === 2) {
    if (!text.trim()) return false
    s.signature = text.trim()
  }
  if (step === 4) {
    if (!text.trim()) return false
    s.blessing = text.trim()
    s.draft = ''
    log(s, '那一年留下的玉牌，换来了一句新婚祝福。')
  }
  s.prologue++
  return true
}
