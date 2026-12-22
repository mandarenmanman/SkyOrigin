import { signatureOK } from './identity.ts'
import {
  head,
  matches,
  positive,
  protocol,
  sign,
  sized,
  verify,
  worldId,
  type Data,
  type Header,
  type Identity,
  type Member,
} from './protocol.ts'
import {
  checkEdition,
  chunks,
  Assembly,
  project,
  publish,
  refreshCollections,
  type Edition,
} from './visit.ts'
import type { Island } from '../state.ts'
import type { Peer } from './harbor.ts'
import { readRecord, revision, saveRecord } from './vault.ts'
import { publishedAlbum, serveCached, Viewer } from './album.ts'

// An owner designates one keeper and one reader per grant. The keeper cannot substitute
// a different edition, reader or signer. A zero-length edition signature revokes the grant.
export type Lease = Header & {
  op: 'permit'
  islandId: string
  owner: string
  keeper: string
  reader: string
  seq: number
  edition: string
  at: number
  signature: string
  album?: string
  tourUntil?: number
}
type Held = { lease: Lease; view?: Edition }
type Records = { issued: Lease[]; held: Held[]; incoming: Lease[] }
function fields(m: Omit<Lease, 'signature'>) {
  return [
    protocol,
    worldId,
    'copy/1',
    'permit',
    m.islandId,
    m.owner,
    m.keeper,
    m.reader,
    m.seq,
    m.edition,
    m.at,
    ...(m.album ? [m.album] : []),
    ...(m.tourUntil ? ['tour/1', m.tourUntil] : []),
  ]
}
export async function leaseFor(
  me: Identity,
  keeper: string,
  reader: string,
  edition: string,
  seq: number,
  album?: string,
  hours?: number,
): Promise<Lease> {
  const at = Date.now()
  const body = {
    ...head('copy/1'),
    op: 'permit' as const,
    islandId: me.islandId,
    owner: me.key,
    keeper,
    reader,
    seq,
    edition,
    at,
    ...(hours ? { tourUntil: at + hours * 3600000 } : {}),
    ...(album ? { album } : {}),
  }
  return { ...body, signature: await sign(me, fields(body)) }
}
export async function checkLease(value: unknown, member: Member, from: string, to: string) {
  const required = 'op islandId owner keeper reader seq edition at signature'
  const schema =
    required + (value && typeof value === 'object' && Object.hasOwn(value, 'tourUntil') ? ' tourUntil' : '')
  if (!matches(value, 'copy/1', schema) && !matches(value, 'copy/1', schema + ' album')) return false
  const m = value as Lease
  return (
    m.op === 'permit' &&
    m.owner === member.key &&
    m.islandId === member.islandId &&
    sized(m.keeper, 32) &&
    sized(m.reader, 32) &&
    positive(m.seq) &&
    positive(m.at) &&
    m.at <= 8640000000000000 &&
    (!Object.hasOwn(m, 'tourUntil') ||
      (!!m.edition &&
        positive(m.tourUntil) &&
        m.tourUntil <= 8640000000000000 &&
        [1, 8, 24, 72].includes((m.tourUntil - m.at) / 3600000))) &&
    (!Object.hasOwn(m, 'album') || (!!m.edition && signatureOK(m.album))) &&
    (m.edition === '' || signatureOK(m.edition)) &&
    new Set([m.owner, m.reader, m.keeper]).size === 3 &&
    ((from === m.owner && to === m.keeper) ||
      (from === m.keeper && to === m.reader) ||
      (from === m.owner && to === m.reader && !m.edition)) &&
    (await verify(m.owner, fields(m), m.signature))
  )
}
export function current(lease: Lease, now = Date.now()) {
  return !!lease.edition && (!lease.tourUntil || (lease.tourUntil > now && lease.at <= now + 300000))
}
export function canServe(saved: Held | undefined, peer: string, token: string): saved is Required<Held> {
  return (
    !!saved?.view &&
    current(saved.lease) &&
    saved.lease.reader === peer &&
    saved.lease.signature === token &&
    saved.view.signature === saved.lease.edition
  )
}
export type Reading = { view: Edition; lease: Lease }
type Pending = { lease: Lease; assembly: Assembly; timer: number }
export class Copies {
  issued = new Map<string, Lease>()
  held = new Map<string, Held>()
  incoming = new Map<string, Lease>()
  reading = new Map<string, Reading>()
  pending = new Map<string, Pending>()
  via = new Map<string, { viewer: Viewer; lease: Lease }>()
  private generation = 0
  private blocked: (key: string) => boolean
  private visible: (key: string, hash: string) => boolean
  private expiry = 0
  private photos: () => boolean
  private key: string
  private me: Identity
  private members: Map<string, Member>
  private peers: Map<string, Peer>
  private island: Island
  private update: (message?: string) => void
  private accept: (edition: Edition) => Promise<boolean>
  private save: () => void
  constructor(
    me: Identity,
    members: Map<string, Member>,
    peers: Map<string, Peer>,
    island: Island,
    update: (message?: string) => void,
    accept: (edition: Edition) => Promise<boolean>,
    save: () => void,
    photos: () => boolean,
    blocked: (key: string) => boolean = () => false,
    visible: (key: string, hash: string) => boolean = () => false,
  ) {
    this.blocked = blocked
    this.visible = visible
    this.me = me
    this.members = members
    this.peers = peers
    this.island = island
    this.update = update
    this.accept = accept
    this.save = save
    this.key = 'copies:' + me.key
    this.photos = photos
  }
  async forget(key: string) {
    for (const m of this.issued.values())
      if (m.keeper === key || m.reader === key) await this.revoke(m.keeper)
    for (const [id, r] of this.held) if (r.lease.reader === key || id === key) this.held.delete(id)
    for (const [id, l] of this.incoming)
      if (l.owner === key || l.keeper === key) {
        this.stopGallery(l.islandId)
        this.cancel(l.keeper)
        this.reading.delete(l.signature)
        this.incoming.delete(id)
      }
    await this.persist()
  }
  private schedule() {
    clearTimeout(this.expiry)
    let until = Infinity
    for (const l of [
      ...this.incoming.values(),
      ...this.issued.values(),
      ...[...this.held.values()].map((x) => x.lease),
    ])
      if (l.tourUntil && l.tourUntil > Date.now()) until = Math.min(until, l.tourUntil)
    if (Number.isFinite(until))
      this.expiry = window.setTimeout(
        () => {
          for (const [id, r] of this.reading) if (!current(r.lease)) this.reading.delete(id)
          for (const [id, r] of this.via) if (!current(r.lease)) this.stopGallery(id)
          for (const [id, r] of this.pending) if (!current(r.lease)) this.cancel(id)
          for (const h of this.held.values()) if (!current(h.lease)) delete h.view
          void this.persist().catch(() => this.update('副本清理未能保存。'))
          this.update('离岛接待已到期，需请岛主重新托付。')
        },
        Math.max(1, Math.min(2147483647, until - Date.now() + 20)),
      )
  }
  private peer(key: string) {
    return [...this.peers.values()].find((p) => p.other.key === key && p.link.features.includes('copy/1'))
  }
  private persist() {
    this.schedule()
    return saveRecord(this.key, {
      issued: [...this.issued.values()],
      held: [...this.held.values()],
      incoming: [...this.incoming.values()],
    })
  }
  async load() {
    const saved = await readRecord<Records>(this.key)
    if (!saved) return
    for (const lease of saved.issued)
      if (await checkLease(lease, this.me, this.me.key, lease.keeper)) this.issued.set(lease.keeper, lease)
    for (const record of saved.held) {
      const { lease, view } = record,
        owner = this.members.get(lease.islandId)
      if (!owner || !(await checkLease(lease, owner, owner.key, this.me.key))) continue
      if (view && (!(await checkEdition(view, owner)) || view.signature !== lease.edition)) continue
      if (!this.blocked(owner.key) && !this.blocked(lease.reader))
        this.held.set(owner.key, current(lease) ? record : { lease })
    }
    for (const m of saved.incoming) {
      const owner = this.members.get(m.islandId)
      if (
        owner &&
        !this.blocked(m.owner) &&
        !this.blocked(m.keeper) &&
        (await checkLease(m, owner, m.keeper, this.me.key))
      )
        this.incoming.set(m.keeper + ':' + owner.key, m)
    }
    this.schedule()
  }
  private relay(lease: Lease) {
    this.peer(lease.reader)?.link.send(lease)
  }
  async connected(p: Peer) {
    this.stopGallery(p.other.islandId)
    if (!p.link.features.includes('copy/1')) return
    const id = p.other.key
    const grant = this.issued.get(id)
    if (grant && !grant.edition) p.link.send(grant)
    for (const m of this.issued.values()) if (!m.edition && m.reader === id) p.link.send(m)
    for (const record of this.held.values()) {
      if (record.lease.reader === id && ((record.view && current(record.lease)) || !record.lease.edition))
        p.link.send(record.lease)
    }
  }
  disconnected(p: Peer) {
    for (const [id, r] of this.via) if (r.lease.keeper === p.other.key) this.stopGallery(id)
    for (const [key, r] of this.reading) if (r.lease.keeper === p.other.key) this.reading.delete(key)
    this.cancel(p.other.key)
  }
  private cancel(keeper: string) {
    clearTimeout(this.pending.get(keeper)?.timer)
    this.pending.delete(keeper)
  }
  available(p: Peer) {
    return [...this.incoming.values()].filter(
      (m) => m.keeper === p.other.key && current(m) && !this.blocked(m.owner),
    )
  }
  async authorize(p: Peer, reader: string, withPhotos = false, hours = 0) {
    if (hours && (![1, 8, 24, 72].includes(hours) || !p.link.features.includes('tour/1')))
      throw Error('请先确认代管时长和对方版本。')
    const generation = this.generation
    const target = this.members.get(reader)
    if (
      !target ||
      this.blocked(target.key) ||
      [p.other.key, this.me.key].includes(target.key) ||
      !p.hosting ||
      !p.link.features.includes('copy/1')
    )
      throw new Error('请先同意代管人登岛，另选一位已登记的读者。')
    const old = this.issued.get(p.other.key)
    if (old && current(old)) throw new Error('请先撤销之前的代管授权。')
    await p.sending
    const view = p.lastSent
    if (!view || !p.hosting || !p.link.active) throw new Error('书架尚未送达。')
    const same = JSON.stringify(project(this.island))
    if ((await publish(this.me, project(this.island), view.seq)).signature !== view.signature)
      throw new Error('书架正在同步，请稍后再试。')
    let album: string | undefined
    if (withPhotos) {
      if (!this.photos() || !p.link.features.includes('gallery/1')) throw new Error('当前未开放照片代管。')
      const { index } = await publishedAlbum(this.me)
      if (!index.items.length) throw new Error('还没有公开照片，请取消附图或先发布照片。')
      album = index.signature
    }
    const seq = await revision('permit:' + this.me.key + ':' + p.other.key, [
      view.signature,
      target.key,
      album ?? '',
      ...(hours ? ['tour', hours, Date.now()] : []),
    ])
    const lease = await leaseFor(this.me, p.other.key, target.key, view.signature, seq, album, hours)
    if (
      p.lastSent !== view ||
      same !== JSON.stringify(project(this.island)) ||
      !p.hosting ||
      !p.link.active ||
      (withPhotos && (generation !== this.generation || !this.photos()))
    )
      throw new Error('公开内容或连接已更新，请重试。')
    this.issued.set(p.other.key, lease)
    await this.persist()
    if (this.issued.get(p.other.key) === lease) p.link.send(lease)
    this.update('已指定代管人和读者')
  }
  async revoke(key: string) {
    const old = this.issued.get(key)
    if (!old?.edition) return
    const seq = await revision('permit:' + this.me.key + ':' + key, ['', old.reader])
    const lease = await leaseFor(this.me, key, old.reader, '', seq)
    this.issued.set(key, lease)
    await this.persist()
    this.peer(key)?.link.send(lease)
    this.relay(lease)
    this.update('已撤销代管，离线方将在重连后更新')
  }
  async invalidateAll() {
    for (const old of this.issued.values()) if (old.edition) await this.revoke(old.keeper)
  }
  async invalidateAlbums() {
    this.generation++
    for (const old of this.issued.values()) if (old.album) await this.revoke(old.keeper)
  }
  // Reconcile unsynchronized offline edits on startup.
  async reconcile() {
    if (![...this.issued.values()].some((m) => m.edition)) return
    const view = project(this.island)
    const seq = await revision('edition:' + this.me.key, view)
    const current = await publish(this.me, view, seq)
    for (const old of this.issued.values())
      if (old.edition && current.signature !== old.edition) await this.revoke(old.keeper)
    if ([...this.issued.values()].some((m) => m.album)) {
      const latest = this.photos() ? (await publishedAlbum(this.me)).index.signature : ''
      for (const old of this.issued.values())
        if (old.album && old.album !== latest) await this.revoke(old.keeper)
    }
  }
  async invalidateEdition(m: Edition) {
    const held = this.held.get(m.owner)
    if (held?.view && held.view.seq < m.seq) {
      delete held.view
      await this.persist()
    }
    for (const [key, r] of this.reading)
      if (r.view.owner === m.owner && r.view.seq < m.seq) {
        this.reading.delete(key)
        this.stopGallery(m.islandId)
      }
  }
  private stopGallery(island: string) {
    this.via.get(island)?.viewer.cancel()
    this.via.delete(island)
  }
  async openGallery(p: Peer, token: string) {
    const lease = this.available(p).find((l) => l.signature === token)
    if (!lease?.album || !p.link.features.includes('gallery/1')) throw new Error('没有这份相册授权。')
    const owner = this.members.get(lease.islandId)
    if (!owner || owner.key !== lease.owner || this.peers.has(owner.islandId))
      throw new Error('请从原岛主的详情直接取图。')
    const id = owner.islandId
    this.stopGallery(id)
    const viewer = new Viewer(
      this.me,
      p.link,
      this.update,
      { owner, token, signature: lease.album },
      this.visible,
    )
    this.via.set(id, { lease, viewer })
    await viewer.load()
    if (this.via.get(id)?.viewer !== viewer || !p.link.active) throw new Error('代管授权已结束。')
    viewer.list()
    return id
  }
  async gallery(p: Peer, m: Data) {
    if (
      !matches(m, 'gallery/1', 'token body') ||
      !signatureOK(m.token) ||
      !m.body ||
      typeof m.body !== 'object'
    )
      return
    const body = m.body as Data
    if (
      body.type !== 'postcard/1' ||
      body.protocol !== protocol ||
      body.worldId !== worldId ||
      typeof body.islandId !== 'string'
    )
      return
    if (body.op === 'list' || body.op === 'get') {
      const owner = this.members.get(body.islandId)
      const saved = owner && this.held.get(owner.key)
      if (!owner || !canServe(saved, p.other.key, m.token) || !saved.lease.album) return
      await serveCached(
        this.me,
        owner,
        saved.lease.album,
        m.token,
        p.link,
        body,
        () => this.held.get(owner.key) === saved && !!saved.view && current(saved.lease) && p.link.active,
      )
      return
    }
    const session = this.via.get(body.islandId)
    if (
      session &&
      current(session.lease) &&
      session.lease.keeper === p.other.key &&
      session.lease.signature === m.token
    )
      await session.viewer.receive(body)
  }
  request(p: Peer, token: string) {
    const lease = this.available(p).find((l) => l.signature === token)
    if (!lease || this.pending.has(p.other.key)) return
    const timer = window.setTimeout(() => {
      this.cancel(p.other.key)
      this.update('副本读取超时')
    }, 15000)
    this.pending.set(p.other.key, { lease, assembly: new Assembly(), timer })
    p.link.send({ ...head('copy/1'), op: 'get', token })
  }
  async handle(p: Peer, m: Data) {
    const id = p.other.key
    if (m.op === 'permit') {
      const lease = m as Lease
      const owner = this.members.get(lease.islandId)
      if (
        !owner ||
        this.blocked(lease.owner) ||
        this.blocked(lease.reader) ||
        this.blocked(lease.keeper) ||
        !(await checkLease(lease, owner, id, this.me.key))
      )
        return
      if (lease.edition && !current(lease)) return
      if (lease.keeper === this.me.key) {
        const old = this.held.get(lease.owner)
        if (old && old.lease.seq >= lease.seq) return
        if (lease.edition && lease.edition !== p.edition?.signature) return
        this.held.set(lease.owner, { lease, view: lease.edition ? p.edition : undefined })
        await this.persist()
        this.relay(lease)
        this.update(lease.edition ? '获准代管一份指定读者的书架' : '岛主撤回了代管副本')
      } else {
        const key = lease.keeper + ':' + lease.owner
        const old = this.incoming.get(key)
        if (old && old.seq >= lease.seq) return
        this.incoming.set(key, lease)
        if (old) {
          if (this.via.get(old.islandId)?.lease.signature === old.signature) this.stopGallery(old.islandId)
          this.reading.delete(old.signature)
          if (this.pending.get(lease.keeper)?.lease.signature === old.signature) this.cancel(lease.keeper)
        }
        await this.persist()
        this.update(lease.edition ? '收到指定给你的代管书架' : '书架代管已撤销')
      }
      return
    }
    if (m.op === 'get' && matches(m, 'copy/1', 'op token') && signatureOK(m.token)) {
      const record = [...this.held.values()].find((r) => r.lease.signature === m.token)
      if (!canServe(record, id, m.token)) {
        p.link.send({ ...head('copy/1'), op: 'missing', token: m.token })
        return
      }
      for (const part of chunks(record.view)) {
        if (
          !(await p.link.drain()) ||
          this.held.get(record.lease.owner) !== record ||
          !current(record.lease) ||
          !record.view
        )
          return
        p.link.send({ ...part, type: 'copy/1', token: m.token })
      }
      return
    }
    const pending = this.pending.get(id)
    if (!pending || pending.lease.signature !== m.token) return
    if (m.op === 'missing') {
      this.cancel(id)
      this.update('代管副本不可用，请直接联系原岛主。')
      return
    }
    if (m.op !== 'part') return
    const { token, ...part } = m
    const result = pending.assembly.receive({ ...part, type: 'visit/1' })
    if (!result) return
    const lease = pending.lease
    const owner = this.members.get(lease.islandId)
    if (
      !owner ||
      result.signature !== lease.edition ||
      !(await checkEdition(result, owner)) ||
      !(await this.accept(result))
    ) {
      this.cancel(id)
      this.update('副本已过期或验证失败')
      return
    }
    if (this.pending.get(id) !== pending || !current(lease) || this.blocked(lease.owner)) return
    this.cancel(id)
    this.reading.set(lease.signature, { lease, view: result })
    if (refreshCollections(this.island, result)) this.save()
    this.update('已核验岛主签名，可阅读副本')
  }
}
