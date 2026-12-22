import { loadPhotos } from '../photos.ts'
import {
  checkedCache,
  indexFor,
  photoParts,
  picture,
  prefix,
  publicAlbum,
  Transfer,
  updateIndex,
  validIndex,
  type Cache,
  type Index,
} from './postcards.ts'
import { decode, head, matches, type Data, type Identity, type Member } from './protocol.ts'
import type { Direct } from './direct.ts'
import { readRecord, revision, saveRecord } from './vault.ts'

// One outstanding request per peer. Only request the photo currently in the reader.
export class Viewer {
  cache?: Cache
  selected = ''
  waiting = false
  error = ''
  private timer = 0
  private transfer?: Transfer
  private key: string
  private peer: Member
  private link: Direct
  private update: () => void
  private token = 0
  private visible: (key: string, hash: string) => boolean
  private via?: { owner: Member; token: string; signature: string }
  constructor(
    me: Identity,
    link: Direct,
    update: () => void,
    via?: { owner: Member; token: string; signature: string },
    visible: (key: string, hash: string) => boolean = () => false,
  ) {
    this.visible = visible
    this.via = via
    this.peer = via?.owner ?? link.other!
    this.key = 'album:' + me.key + ':' + this.peer.key
    this.link = link
    this.update = update
  }
  async load() {
    const cache = await readRecord<Cache>(this.key)
    this.cache = await checkedCache(cache, this.peer)
  }
  cancel(reason = '') {
    clearTimeout(this.timer)
    this.error = reason
    this.waiting = false
    this.transfer = undefined
    this.token++
  }
  private request(msg: Data) {
    const outgoing = this.via ? { ...head('gallery/1'), token: this.via.token, body: msg } : msg
    if (!this.link.active || !this.link.send(outgoing)) {
      this.cancel('没有可用的直连')
      this.update()
      return
    }
    this.waiting = true
    this.timer = window.setTimeout(() => {
      this.cancel('取图超时，请重试')
      this.update()
    }, 20000)
    this.update()
  }
  list() {
    if (this.waiting) return
    this.cancel()
    this.request(picture(this.peer.islandId, 'list'))
  }
  show(id: string) {
    const cache = this.cache
    if (!cache || cache.conflict || this.waiting || !cache.index.items.some((t) => t[0] === id)) return
    this.cancel()
    this.selected = id
    if (!this.visible(this.peer.key, id) || cache.files[id]) return this.update()
    if (this.via && cache.index.signature !== this.via.signature) {
      this.error = '这份代管目录已过期，请向原岛主取图。'
      return this.update()
    }
    this.transfer = new Transfer(cache.index, id)
    this.request({ ...picture(this.peer.islandId, 'get'), seq: cache.index.seq, hash: id })
  }
  async clear() {
    this.cancel()
    if (this.cache) {
      this.cache.files = {}
      await saveRecord(this.key, this.cache)
    }
    this.update()
  }
  async receive(m: Data) {
    if (!this.waiting || m.islandId !== this.peer.islandId) return
    const token = this.token
    try {
      if (matches(m, 'postcard/1', 'op islandId') && m.op === 'unavailable') {
        this.cancel('对方没有提供这张照片或目录已更新')
      } else if (!this.transfer && m.op === 'index') {
        if (!(await validIndex(m, this.peer))) throw new Error('明信片目录未通过校验')
        if (this.via && m.signature !== this.via.signature) throw new Error('目录与托付的版本不符')
        if (token !== this.token) return
        const cache = updateIndex(this.cache, m as Index)
        this.cache = cache
        this.cancel()
        const version = this.token
        await saveRecord(this.key, cache)
        if (version !== this.token) return
        this.selected = ''
        if (cache.conflict) this.error = '同版目录冲突，已暂停展示'
        else if (cache.index.items.length) return this.show(cache.index.cover ?? cache.index.items[0][0])
      } else if (this.transfer && m.op === 'chunk') {
        const result = await this.transfer.receive(m)
        if (!result || this.token !== token || !this.cache || this.cache.index !== this.transfer.index) return
        if (!this.visible(this.peer.key, this.transfer.id)) {
          this.cancel()
          return this.update()
        }
        const files = this.cache.files
        files[this.transfer.id] = result
        while (Object.keys(files).length > 6) delete files[Object.keys(files)[0]]
        this.cancel()
        await saveRecord(this.key, this.cache)
      } else return
    } catch {
      if (token === this.token) this.cancel('取图失败，已丢弃未通过校验的数据')
    }
    this.update()
  }
}

export async function publishedAlbum(me: Identity) {
  const album = await publicAlbum(await loadPhotos())
  const seq = await revision('album:' + me.key, [album.cover, album.items])
  const index = await indexFor(me, album, seq)
  return { album, index }
}

// A keeper has no access to the owner's personal album. It can serve only bytes
// it previously fetched and verified under the exact authorized index.
export async function serveCached(
  me: Identity,
  owner: Member,
  signature: string,
  token: string,
  d: Direct,
  m: Data,
  allowed: () => boolean,
) {
  const send = (body: object) => allowed() && d.send({ ...head('gallery/1'), token, body })
  const unavailable = () => send(picture(owner.islandId, 'unavailable'))
  if (!allowed() || m.islandId !== owner.islandId) return
  const cache = await checkedCache(await readRecord<Cache>('album:' + me.key + ':' + owner.key), owner)
  if (!cache || cache.conflict || cache.index.signature !== signature) return unavailable()
  if (matches(m, 'postcard/1', 'op islandId') && m.op === 'list') return send(cache.index)
  if (
    !matches(m, 'postcard/1', 'op islandId seq hash') ||
    m.op !== 'get' ||
    typeof m.hash !== 'string' ||
    m.seq !== cache.index.seq ||
    !Object.hasOwn(cache.files, m.hash)
  )
    return unavailable()
  const encoded = cache.files[m.hash]
    .slice(prefix.length)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
  const files = new Map([[m.hash, decode(encoded)]])
  for (const part of photoParts(cache.index, { ...cache.index, files }, m)) {
    if (!(await d.drain()) || !send(part)) return
  }
}
export async function servePhotos(me: Identity, d: Direct, m: Data, allowed: () => boolean) {
  const unavailable = () => {
    d.send(picture(me.islandId, 'unavailable'))
  }
  if (!allowed() || m.islandId !== me.islandId) return unavailable()
  try {
    const { album, index } = await publishedAlbum(me)
    if (!allowed()) return unavailable()
    if (matches(m, 'postcard/1', 'op islandId') && m.op === 'list') {
      d.send(index)
      return
    }
    let sent = false
    for (const part of photoParts(index, album, m)) {
      if (!(await d.drain()) || !allowed()) return unavailable()
      sent = true
      d.send(part)
    }
    if (!sent) unavailable()
  } catch {
    unavailable()
  }
}
