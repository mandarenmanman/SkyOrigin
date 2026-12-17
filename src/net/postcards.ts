import type { Photo } from '../photos.ts'
import {
  decode,
  encode,
  hash,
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

export const maxPhoto = 4194304
const block = 12288
export const prefix = 'data:image/webp;base64,'
export const picture = (islandId: string, op: string) => ({ ...head('postcard/1'), op, islandId })
type Item = [hash: string, bytes: number, title: string, note: string]
export type Index = Header & {
  op: string
  islandId: string
  owner: string
  seq: number
  cover: string | null
  items: Item[]
  signature: string
}
export type Album = { cover: string | null; items: Item[]; files: Map<string, Uint8Array<ArrayBuffer>> }
export type Cache = { index: Index; at: number; files: Record<string, string>; conflict: boolean }
function fields(m: Omit<Index, 'signature'>) {
  return [protocol, m.worldId, 'postcard/1', 'index', m.islandId, m.owner, m.seq, m.cover, m.items]
}
export async function indexFor(me: Identity, a: Album, seq: number): Promise<Index> {
  const m = { ...picture(me.islandId, 'index'), owner: me.key, seq, cover: a.cover, items: a.items }
  return { ...m, signature: await sign(me, fields(m)) }
}
export async function validIndex(value: unknown, member: Member, world = worldId) {
  if (!matches(value, 'postcard/1', 'op islandId owner seq cover items signature', world)) return false
  const m = value as Index
  if (
    m.op !== 'index' ||
    m.islandId !== member.islandId ||
    m.owner !== member.key ||
    !positive(m.seq) ||
    !Array.isArray(m.items) ||
    m.items.length > 64
  )
    return false
  const ids = new Set<string>()
  for (const item of m.items) {
    if (
      !Array.isArray(item) ||
      item.length !== 4 ||
      !sized(item[0], 32) ||
      ids.has(item[0]) ||
      !positive(item[1]) ||
      item[1] > maxPhoto ||
      !textField(item[2], 30) ||
      !textField(item[3], 160)
    )
      return false
    ids.add(item[0])
  }
  return (m.cover === null || ids.has(m.cover)) && verify(m.owner, fields(m), m.signature)
}
export function updateIndex(cache: Cache | undefined, index: Index): Cache {
  if (cache) {
    if (index.seq < cache.index.seq) return cache
    if (index.seq === cache.index.seq) {
      if (cache.index.signature !== index.signature) return { ...cache, conflict: true, files: {} }
      return { ...cache, at: Date.now() }
    }
  }
  const files: Record<string, string> = {}
  if (cache) for (const [id] of index.items) if (cache.files[id]) files[id] = cache.files[id]
  return { index, at: Date.now(), files, conflict: false }
}
// Treat disk data as untrusted too. A signed index authenticates the expected
// hashes, but it cannot guarantee that the cached bytes are still intact.
export async function checkedCache(
  value: Cache | undefined,
  member: Member,
  world = worldId,
): Promise<Cache | undefined> {
  if (!value || !(await validIndex(value.index, member, world))) return
  const result: Cache = {
    index: value.index,
    files: {},
    at: Number.isSafeInteger(value.at) ? value.at : 0,
    conflict: value.conflict !== false,
  }
  if (result.conflict) return result
  let count = 0
  for (const [id, length] of result.index.items) {
    const url = value.files?.[id]
    if (
      typeof url !== 'string' ||
      url.length !== prefix.length + Math.ceil(length / 3) * 4 ||
      !url.startsWith(prefix)
    )
      continue
    try {
      const bytes = decode(
        url.slice(prefix.length).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''),
      )
      if (bytes.length !== length || !dimensions(bytes) || (await hash(bytes)) !== id) continue
      result.files[id] = url
      if (++count >= 6) break
    } catch {
      /* A damaged photo must not hide the rest of the signed index. */
    }
  }
  return result
}
// Accept only bounded static WebP that does not carry private metadata or animation.
export function dimensions(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length < 20 || bytes.length > maxPhoto) return
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const str = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  const u32 = (at: number) => v.getUint32(at, true)
  const u24 = (at: number) => v.getUint16(at, true) + 65536 * bytes[at + 2]
  if (str(0) !== 'RIFF' || u32(4) !== bytes.length - 8 || str(8) !== 'WEBP') return
  let w = 0,
    h = 0,
    xw = 0,
    xh = 0,
    alpha = false
  for (let p = 12; p < bytes.length;) {
    if (p + 8 > bytes.length || w) return
    const tag = str(p),
      n = u32(p + 4),
      start = p + 8
    p = start + n + (n % 2)
    if (p > bytes.length || !n) return
    if (tag === 'VP8X' && start === 20 && n === 10 && (bytes[start] & ~16) === 0) {
      xw = 1 + u24(start + 4)
      xh = 1 + u24(start + 7)
    } else if (tag === 'ALPH' && xw && !alpha) alpha = true
    else if (tag === 'VP8L' && !alpha && n >= 5 && bytes[start] === 47 && bytes[start + 4] < 32) {
      const dims = u32(start + 1)
      w = 1 + (dims & 16383)
      h = 1 + ((dims >>> 14) & 16383)
    } else if (tag === 'VP8 ' && n >= 10 && u24(start + 3) === 0x2a019d) {
      w = v.getUint16(start + 6, true) & 16383
      h = v.getUint16(start + 8, true) & 16383
    } else return
  }
  if (w > 0 && h > 0 && w <= 4096 && h <= 4096 && (!xw || (xw === w && xh === h))) return [w, h]
}

// Chromium adds a color profile to opaque canvas exports. Send only the encoded
// image chunk; the private original and the compressed pixel payload stay unchanged.
export function withoutProfile(data: Uint8Array<ArrayBuffer>) {
  if (data.length < 46) return data
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const tag = (i: number) => String.fromCharCode(...data.subarray(i, i + 4))
  if (
    tag(0) !== 'RIFF' ||
    tag(8) !== 'WEBP' ||
    tag(12) !== 'VP8X' ||
    v.getUint32(16, true) !== 10 ||
    data[20] !== 32 ||
    tag(30) !== 'ICCP' ||
    v.getUint32(4, true) !== data.length - 8
  )
    return data
  const n = v.getUint32(34, true)
  const offset = 38 + n + (n % 2)
  if (offset + 8 > data.length || !['VP8 ', 'VP8L'].includes(tag(offset))) return data
  const result = new Uint8Array(12 + data.length - offset)
  result.set(data.subarray(0, 12))
  result.set(data.subarray(offset), 12)
  new DataView(result.buffer).setUint32(4, result.length - 8, true)
  return result
}
export async function publicAlbum(photos: Photo[]): Promise<Album> {
  const album: Album = { cover: null, items: [], files: new Map() }
  for (const p of photos) {
    if (!p.published || !p.url.startsWith(prefix)) continue
    const data = p.url.slice(prefix.length)
    if (data.length > Math.ceil(maxPhoto / 3) * 4) continue
    const bytes = withoutProfile(decode(data.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')))
    if (!dimensions(bytes)) continue
    const id = await hash(bytes)
    if (p.cover) album.cover = id
    if (album.files.has(id)) continue
    album.files.set(id, bytes)
    album.items.push([id, bytes.length, p.title, p.note])
    if (album.items.length > 64) throw new Error('联机相册最多公开 64 张照片')
  }
  return album
}
export function* photoParts(index: Index, album: Album, m: Data) {
  if (
    !matches(m, 'postcard/1', 'op islandId seq hash') ||
    m.op !== 'get' ||
    m.islandId !== index.islandId ||
    typeof m.hash !== 'string' ||
    m.seq !== index.seq ||
    !index.items.some((t) => t[0] === m.hash)
  )
    return
  const data = album.files.get(m.hash)
  if (!data) return
  for (let offset = 0; offset < data.length; offset += block) {
    yield {
      ...picture(index.islandId, 'chunk'),
      seq: index.seq,
      hash: m.hash,
      offset,
      data: encode(data.subarray(offset, offset + block)),
    }
  }
}

export class Transfer {
  index: Index
  id: string
  private bytes: Uint8Array<ArrayBuffer>
  private offset = 0
  constructor(index: Index, id: string) {
    const item = index.items.find((i) => i[0] === id)
    if (!item || item[1] > maxPhoto) throw new Error('照片不在公开目录内')
    this.bytes = new Uint8Array(item[1])
    this.index = index
    this.id = id
  }
  async receive(m: Data) {
    if (
      !matches(m, 'postcard/1', 'op islandId seq hash offset data', this.index.worldId) ||
      m.op !== 'chunk' ||
      m.islandId !== this.index.islandId ||
      m.seq !== this.index.seq ||
      m.hash !== this.id ||
      m.offset !== this.offset ||
      typeof m.data !== 'string' ||
      m.data.length > 16384
    )
      throw new Error('照片分块不匹配')
    const chunk = decode(m.data)
    if (chunk.length > block || this.offset + chunk.length > this.bytes.length)
      throw new Error('照片长度不符')
    this.bytes.set(chunk, this.offset)
    this.offset += chunk.length
    if (this.offset !== this.bytes.length) return
    if ((await hash(this.bytes)) !== this.id || !dimensions(this.bytes)) throw new Error('照片未通过校验')
    if (typeof createImageBitmap !== 'undefined') {
      const bmp = await createImageBitmap(new Blob([this.bytes], { type: 'image/webp' }))
      bmp.close()
    }
    const b64 = encode(this.bytes).replaceAll('-', '+').replaceAll('_', '/')
    return prefix + b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')
  }
}
