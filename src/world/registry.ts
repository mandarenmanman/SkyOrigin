import { enterWorld, practice, worldId, parse, type Identity } from '../net/protocol.ts'
import { identity, record } from '../net/vault.ts'
import type { Harbor } from '../net/harbor.ts'
import { fresh, restore, storageKey, type Island } from '../state.ts'
import { audit, merge, endorse, type Book, type State } from './rules.ts'

const selected = 'skyorigin.selected.pq1'
const fileLimit = 2097152
type Summary = { id: string; name: string }
const ledgerKey = (account: string, id: string) => 'council:' + account + ':' + id
export const activeWorld = () => worldId !== practice

export function changeWorld(id: string) {
  if (id === practice) sessionStorage.removeItem(selected)
  else sessionStorage.setItem(selected, id)
  window.location.reload()
}

export async function resumeWorld(s: Island, h: Harbor) {
  const id = sessionStorage.getItem(selected)
  if (!id) return
  try {
    return await openWorld(id, s, h)
  } catch (error) {
    sessionStorage.removeItem(selected)
    throw error
  }
}
async function openWorld(id: string, s: Island, h: Harbor) {
  const me = await identity(s.id)
  const book = await record<Book>(ledgerKey(me.key, id))
  if (!book || book.genesis.world !== id) throw new Error('找不到世界记录')
  const state = await audit(book)
  const citizen = state.citizens.get(me.key)
  if (!citizen?.active) throw new Error('本机尚未取得该世界的成员资格')
  const key = storageKey + '.' + citizen.islandId
  const raw = localStorage.getItem(key)
  const data = raw ? restore(raw) : { ...fresh(), id: citizen.islandId }
  if (data.id !== citizen.islandId) throw new Error('世界存档归属不符')
  enterWorld(id)
  h.inviteSlots = [...state.citizens.values()]
    .filter((c) => c.inviter === me.key)
    .map((c) => ({ key: c.key, islandId: c.islandId, slot: c.slot, active: c.active }))
  const inviter = state.citizens.get(citizen.inviter)
  if (inviter?.active) h.inviter = { key: inviter.key, islandId: inviter.islandId }
  h.certified = {
    name: book.genesis.name,
    me: { ...me, islandId: citizen.islandId },
    members: [...state.citizens.values()]
      .filter((c) => c.active)
      .map(({ key, islandId }) => ({ key, islandId })),
  }
  // Keep the same reference used by the scene, but never carry optional fields
  // (especially a practice wallet) into a newly created world's first save.
  for (const name of Object.keys(s)) if (!Object.hasOwn(data, name)) Reflect.deleteProperty(s, name)
  Object.defineProperties(s, Object.getOwnPropertyDescriptors(data))
  return { key, raw }
}

export class Registry {
  private me: Identity
  book?: Book
  state?: State
  incoming?: Book
  private base?: Book
  constructor(me: Identity) {
    this.me = me
  }
  async list() {
    return (await record<Summary[]>('directory:' + this.me.key)) ?? []
  }
  async choose(id: string) {
    const current = await record<Book>(ledgerKey(this.me.key, id))
    if (!current) throw new Error('请重新导入世界记录')
    this.state = await audit(current)
    this.book = current
    this.base = current
    this.incoming = undefined
  }
  async preview(text: string) {
    const value = parse(text, fileLimit) as Book
    await audit(value)
    const existing = await record<Book>(ledgerKey(this.me.key, value.genesis.world))
    const result = await merge(existing, value)
    const state = await audit(result)
    if (
      !result.genesis.founders.includes(this.me.key) &&
      !state.citizens.has(this.me.key) &&
      result.proposal?.target !== this.me.key
    )
      throw new Error('这份记录没有包含发给你的邀请')
    this.base = existing
    this.incoming = result
  }
  private async lock(scope: string, digest: string) {
    await record<string>('vote:' + this.me.key + ':' + scope, (old) => {
      if (old && old !== digest) throw new Error('这一轮已签署其他结果，保持等待。请导入足额见证的记录。')
      return digest
    })
  }
  async sign() {
    if (!this.book) return
    await this.store(await endorse(this.book, this.me, (scope, digest) => this.lock(scope, digest)))
  }
  async store(book: Book, first = false) {
    const state = await audit(book)
    const { world: id, name } = book.genesis
    if (first) this.base = undefined
    if (new TextEncoder().encode(JSON.stringify(book)).length > fileLimit)
      throw new Error('世界记录超过当前原型的 2 MiB 上限')
    if (book.genesis.seals.some(([k]) => k === this.me.key))
      await this.lock(id + ':genesis', state.genesisHash)
    await record<Book>(ledgerKey(this.me.key, id), (old) => {
      if (JSON.stringify(old) !== JSON.stringify(this.base))
        throw new Error('另一窗口已经更新世界记录，请重新打开')
      return book
    })
    await record<Summary[]>('directory:' + this.me.key, (old) => [
      { id, name },
      ...(old ?? []).filter((k) => k.id !== id),
    ])
    this.state = state
    this.base = this.book = book
    this.incoming = undefined
  }
}
