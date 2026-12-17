import { fresh, kinds, pages, safeId, type Island } from '../state.ts'
import type { Decor } from '../decor.ts'
import { blocks, blockLimit, BlockReader } from './blocks.ts'
import {
  head,
  matches,
  positive,
  protocol,
  sign,
  sized,
  textField,
  verify,
  worldId,
  type Data,
  type Header,
  type Identity,
  type Member,
} from './protocol.ts'

export type PublicView = {
  name: string
  repaired: boolean
  lofts: [id: string, name: string, slot: number][]
  decor: [number, Decor][]
  books: [id: string, loft: string, title: string, body: string][]
  recommendations: [
    id: string,
    loft: string,
    islandId: string,
    owner: string,
    article: string,
    blurb: string,
  ][]
}
export type Edition = Header &
  PublicView & { op: 'edition'; islandId: string; owner: string; seq: number; signature: string }
export const visit = (op: string) => ({ ...head('visit/1'), op })
export const MAX_VIEW = blockLimit
// Explicit, narrow projection. Source text in saved copies, private titles, reading links,
// story, logs, inventory, photos, unreleased edits and timestamps must never cross this boundary.
export function project(s: Island): PublicView {
  const visible = pages(s, true)
  return {
    name: s.name,
    repaired: s.repaired,
    lofts: s.lofts.map((l) => [l.id, l.name, l.slot]),
    decor: Object.entries(s.decor).map(([slot, kind]) => [Number(slot), kind!]),
    books: visible.filter((p) => !p.source).map((p) => [p.id, p.loft ?? 'home', p.title, p.text]),
    recommendations: visible
      .filter((p) => p.source && !p.source.withdrawn)
      .map((p) => {
        const src = p.source!
        return [p.id, p.loft ?? 'home', src.islandId, src.owner, src.article, src.blurb]
      }),
  }
}
export function sceneIsland(m: PublicView): Island {
  const island = fresh()
  island.name = m.name
  island.lofts = m.lofts.map(([id, name, slot]) => ({ id, name, slot }))
  island.decor = Object.fromEntries(m.decor)
  island.repaired = m.repaired
  return island
}

function fields(m: Omit<Edition, 'signature'>) {
  return [
    protocol,
    worldId,
    'visit/1',
    'edition',
    m.islandId,
    m.owner,
    m.seq,
    m.name,
    m.repaired,
    m.lofts,
    m.decor,
    m.books,
    m.recommendations,
  ]
}
export async function publish(me: Identity, v: PublicView, seq: number): Promise<Edition> {
  const body = {
    ...visit('edition'),
    op: 'edition' as const,
    islandId: me.islandId,
    owner: me.key,
    seq,
    ...v,
  }
  return { ...body, signature: await sign(me, fields(body)) }
}
export async function checkEdition(value: unknown, peer: Member) {
  if (
    !matches(
      value,
      'visit/1',
      'op islandId owner seq name repaired lofts decor books recommendations signature',
    )
  )
    return false
  const m = value as Edition
  if (
    m.op !== 'edition' ||
    m.islandId !== peer.islandId ||
    m.owner !== peer.key ||
    !positive(m.seq) ||
    typeof m.repaired !== 'boolean' ||
    !textField(m.name, 32) ||
    !m.name.trim() ||
    !Array.isArray(m.lofts) ||
    m.lofts.length > 9 ||
    !Array.isArray(m.decor) ||
    m.decor.length > 8 ||
    !Array.isArray(m.books) ||
    !Array.isArray(m.recommendations) ||
    m.books.length + m.recommendations.length > 4096
  )
    return false
  const ids = new Set<string>(),
    slots = new Set<number>(),
    structures = new Map<number, string>()
  for (const part of m.decor) {
    if (!Array.isArray(part) || part.length !== 2) return false
    const [i, k] = part
    if (
      !Number.isInteger(i) ||
      i < 0 ||
      i > 7 ||
      structures.has(i) ||
      typeof k !== 'string' ||
      !Object.hasOwn(kinds, k)
    )
      return false
    structures.set(i, k)
  }
  for (const loft of m.lofts) {
    if (!Array.isArray(loft) || loft.length !== 3) return false
    const [id, name, slot] = loft
    if (
      !safeId(id) ||
      !textField(name, 12) ||
      ids.has(id) ||
      slots.has(slot) ||
      (id === 'home' ? slot !== -1 : structures.get(slot) !== 'loft')
    )
      return false
    ids.add(id)
    slots.add(slot)
  }
  if (!ids.has('home') || m.decor.some(([i, k]) => k === 'loft' && !slots.has(i))) return false
  const titles = new Set<string>()
  for (const row of [...m.books, ...m.recommendations]) {
    if (!Array.isArray(row) || !safeId(row[0]) || titles.has(row[0]) || !ids.has(row[1])) return false
    titles.add(row[0])
  }
  if (
    !m.books.every((r) => r.length === 4 && textField(r[2], 28) && textField(r[3], 4000)) ||
    !m.recommendations.every(
      (r) => r.length === 6 && safeId(r[2]) && sized(r[3], 32) && safeId(r[4]) && textField(r[5], 160),
    )
  )
    return false
  return verify(m.owner, fields(m), m.signature)
}
export function collect(s: Island, edition: Edition, id: string, loft: string) {
  const book = edition.books.find((b) => b[0] === id)
  if (
    !book ||
    !s.lofts.some((l) => l.id === loft) ||
    s.id === edition.islandId ||
    s.notes.some((p) => p.source?.owner === edition.owner && p.source.article === id)
  )
    return false
  s.notes.unshift({
    id: crypto.randomUUID(),
    title: book[2],
    text: book[3],
    published: false,
    loft,
    source: {
      islandId: edition.islandId,
      owner: edition.owner,
      article: id,
      seq: edition.seq,
      name: edition.name,
      at: Date.now(),
      blurb: '',
      withdrawn: false,
    },
  })
  return true
}
// A newer complete edition supersedes old copies. A withdrawn recommendation stays private
// even if the author later publishes that article again.
export function refreshCollections(s: Island, edition: Edition) {
  let changed = false
  for (const p of s.notes) {
    const src = p.source
    if (!src || src.owner !== edition.owner || src.islandId !== edition.islandId || src.seq >= edition.seq)
      continue
    const book = edition.books.find((b) => b[0] === src.article)
    src.at = Date.now()
    src.seq = edition.seq
    src.name = edition.name
    src.withdrawn = !book
    if (!book) p.published = false
    p.title = book?.[2] ?? ''
    p.text = book?.[3] ?? ''
    changed = true
  }
  return changed
}

export function* chunks(m: Edition) {
  for (const part of blocks(m, '公开书架超过 2 MiB，请减少公开内容'))
    yield { ...visit('part'), seq: m.seq, ...part }
}
export class Assembly {
  private reader = new BlockReader()
  private seq = 0
  receive(m: Data) {
    if (!matches(m, 'visit/1', 'op seq size offset data') || m.op !== 'part' || !positive(m.seq))
      throw new Error('书架分块错误')
    if (m.offset === 0) this.seq = m.seq
    if (this.seq !== m.seq) throw new Error('书架版本不一致')
    const result = this.reader.receive(m)
    if (!result) return
    if (result.seq !== this.seq) throw new Error('书架版本不符')
    return result as Edition
  }
}
