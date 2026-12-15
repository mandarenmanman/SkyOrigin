import type { Decor } from './decor.ts'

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
}
export interface Page {
  id: string
  title: string
  text: string
  published: boolean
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
export const storageKey = 'skyorigin.home.v1'
export function restore(raw: string | null): Island {
  if (!raw) return fresh()
  const s = JSON.parse(raw) as Island
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0
  if (
    s?.version !== 1 ||
    typeof s.name !== 'string' ||
    typeof s.id !== 'string' ||
    ![1, 2, 4].includes(s.speed) ||
    !count(s.prologue) ||
    s.prologue > 5 ||
    !Number.isFinite(s.seconds) ||
    s.seconds < 0 ||
    !Number.isFinite(s.harvestedAt) ||
    ![s.signature, s.blessing, s.draft].every((t) => typeof t === 'string') ||
    !Array.isArray(s.notes) ||
    !s.notes.every(
      (p) =>
        p && [p.id, p.title, p.text].every((t) => typeof t === 'string') && typeof p.published === 'boolean',
    ) ||
    !Array.isArray(s.log) ||
    !s.log.every((t) => typeof t === 'string') ||
    !s.decor ||
    !Object.entries(s.decor).every(
      ([slot, kind]) => /^[0-5]$/.test(slot) && kind && Object.hasOwn(kinds, kind),
    ) ||
    !roles.every((r) => typeof s.work?.[r] === 'boolean') ||
    !Object.keys(resources).every((r) => count(s.stock?.[r as Resource]))
  )
    throw new Error('无法读取存档')
  return s
}
const dayLength = 1440
export function clock(s: Island) {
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
  return s.harvestedAt < 0 ? 0 : Math.max(0, s.harvestedAt + growTime - s.seconds)
}
export type Job = 'field' | 'repair' | 'mill' | 'oven' | 'gather'
export function perform(s: Island, job: Job) {
  const v = s.stock
  switch (job) {
    case 'field':
      if (untilRipe(s) > 0) return false
      v.wheat += 6
      s.harvestedAt = s.seconds
      log(s, '艾米收下了 6 捆小麦。')
      break
    case 'repair':
      if (v.wood < 4 || s.repaired) return false
      v.wood -= 4
      s.repaired = true
      log(s, '阿砚修好了水磨坊的轮轴。')
      break
    case 'mill':
      if (!s.repaired || v.wheat < 2) return false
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
    case 'gather':
      v.wood += 3
      log(s, '码头送来了 3 份木材。')
      break
  }
  return true
}
// One simulation second equals one minute of island time. Only foreground play advances it.
export function advance(s: Island, seconds: number) {
  const end = s.seconds + seconds
  for (let t = Math.floor(s.seconds) + 1; t <= end; t++) {
    s.seconds = t
    if (t % 60 === 0) perform(s, 'gather')
    if (s.work.farmer && s.harvestedAt >= 0 && t - s.harvestedAt >= growTime + 20) perform(s, 'field')
    if (s.work.miller && s.milled > 0 && t % 36 === 0 && s.stock.flour < 12) perform(s, 'mill')
    if (s.work.baker && s.made > 0 && t % 48 === 0 && s.stock.bread + 2 <= 36 && s.stock.wood >= 3)
      perform(s, 'oven')
  }
  s.seconds = end
}
export function place(s: Island, kind: Decor, slot: number, from?: number) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= 6 || s.decor[slot]) return false
  if (from !== undefined) {
    if (s.decor[from] !== kind) return false
    delete s.decor[from]
  } else {
    if (s.stock.wood < kinds[kind].cost) return false
    s.stock.wood -= kinds[kind].cost
  }
  s.decor[slot] = kind
  s.planted = true
  log(s, (from !== undefined ? '迁移了' : '安置了') + kinds[kind].name + '。')
  return true
}
export function remove(s: Island, slot: number) {
  const kind = s.decor[slot]
  if (!kind) return
  delete s.decor[slot]
  s.stock.wood += kinds[kind].cost
  log(s, '收起了' + kinds[kind].name + '，木材已归还。')
}
export function pages(s: Island, guest: boolean) {
  return s.notes.filter((p) => !guest || p.published === true)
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
