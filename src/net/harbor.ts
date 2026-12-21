import { type Island, safeId } from '../state.ts'
import type { TurnAccess } from './turn.ts'
import { Direct, readSignal, type Signal } from './direct.ts'
import {
  Chart,
  head,
  makeCard,
  matches,
  services,
  sign,
  verify,
  worldId,
  parse,
  protocol,
  sized,
  type Card,
  type Data,
  type Identity,
  type Member,
} from './protocol.ts'
import { identity, readRecord, rememberEdition, revision, saveRecord } from './vault.ts'
import { Copies } from './copies.ts'
import { JadeDesk } from '../jade/wallet.ts'
import { Receipts } from '../jade/receipts.ts'
import { Chats, type History } from '../talk/chats.ts'
import { walk, type Visitor } from '../walk.ts'
import {
  Assembly,
  chunks,
  visit,
  checkEdition,
  project,
  publish,
  refreshCollections,
  type Edition,
} from './visit.ts'
import { Viewer, servePhotos } from './album.ts'
import { RelayPort } from '../relay/port.ts'
import { Counter } from '../shop/counter.ts'
import { Metrics } from './metrics.ts'
import { Finder } from '../discovery/finder.ts'

export type Mode = 'open' | 'quiet' | 'closed'
type Settings = {
  mode: Mode
  photos: boolean
  members: Member[]
  cards: Card[]
  conflicts: Card[]
  pending: Card[]
}
export type Peer = {
  link: Direct
  other: Member
  seen: Set<string>
  request: boolean
  hosting: boolean
  visiting: 'none' | 'waiting' | 'granted'
  edition?: Edition
  lastSent?: Edition
  assembly: Assembly
  viewer: Viewer
  visitor?: Visitor
  sending: Promise<void>
  hostToken: number
  photosSeen: boolean
  timeout: number
}
export type Listener = (message?: string) => void
export class Harbor {
  me!: Identity
  certified?: { me: Identity; members: Member[]; name: string }
  chart = new Chart()
  copies!: Copies
  jade!: JadeDesk
  receipts!: Receipts
  chats!: Chats
  relay!: RelayPort
  finder!: Finder
  shop!: Counter
  metrics = new Metrics()
  peers = new Map<string, Peer>()
  mode: Mode = 'quiet'
  photos = false
  pending?: Direct
  output = ''
  candidate?: Signal
  info = ''
  private island: Island
  private storage = ''
  private timer = 0
  private albums = 0
  private update: Listener
  private save: () => boolean
  private lastName = ''
  private lastView = ''
  private publishing = Promise.resolve()
  constructor(island: Island, update: Listener, save: () => boolean) {
    this.island = island
    this.update = update
    this.save = save
  }
  async load() {
    const me = this.certified?.me ?? (await identity(this.island.id))
    if (this.certified) for (const member of this.certified.members) this.chart.register(member)
    this.storage = worldId + ':chart:' + me.key
    this.chart.register(me)
    const config = await readRecord<Settings>(this.storage)
    if (config) {
      this.mode = ['open', 'quiet', 'closed'].includes(config.mode) ? config.mode : 'quiet'
      this.photos = config.photos === true
      if (!this.certified) for (const member of config.members) this.chart.register(member)
      for (const card of [...config.cards, ...config.conflicts, ...config.pending])
        await this.chart.accept(card)
    }
    this.copies = new Copies(
      me,
      this.chart.members,
      this.peers,
      this.island,
      this.update,
      (ed) => rememberEdition(me.key + ':' + ed.owner, ed.seq, ed.signature),
      () => {
        this.save()
        this.change()
      },
      () => this.photos && this.mode !== 'closed',
    )
    await this.copies.load()
    await this.copies.reconcile()
    this.jade = new JadeDesk(this.island, me, this.chart.members, this.peers, this.save, this.update)
    await this.jade.load()
    this.receipts = new Receipts(me, this.update)
    await this.receipts.load()
    const channelKey = 'talk:' + me.key
    this.chats = new Chats(me, this.peers, (data) => saveRecord(channelKey, data), this.update)
    await this.chats.restore(await readRecord<History>(channelKey))
    this.me = me
    this.shop = new Counter(this, this.island, this.save, this.update)
    await this.shop.load()
    this.finder = new Finder(this, this.update)
    this.relay = new RelayPort(this, this.update)
    await this.relay.load()
    this.lastName = this.island.name
    this.lastView = JSON.stringify(project(this.island))
  }
  private remember() {
    const config: Settings = {
      mode: this.mode,
      photos: this.photos,
      members: [...this.chart.members.values()],
      cards: [...this.chart.cards.values()],
      conflicts: [...this.chart.conflicts.values()],
      pending: [...this.chart.pending.values()],
    }
    return saveRecord(this.storage, config)
  }
  name(id: string) {
    const p = this.peers.get(id)
    return p?.edition?.name ?? this.chart.cards.get(id)?.name ?? '岛主 ' + id.slice(0, 6)
  }
  async setMode(mode: Mode) {
    const previous = this.mode
    this.mode = mode
    if (mode === 'closed') {
      this.finder.stop()
      // Local access must close even if persisting a withdrawal fails.
      try {
        await this.relay.restrict(true)
        await this.copies.invalidateAll()
      } finally {
        this.shutdown(false)
        await this.remember()
        this.update()
      }
      return
    } else if (mode === 'quiet' && previous === 'open') await this.relay.restrict(false)
    await this.remember()
    if (mode === 'open') for (const p of this.peers.values()) await this.introduce(p)
    this.update()
  }
  async togglePhotos() {
    this.photos = !this.photos
    await this.remember()
    this.photoChanged(true)
    this.update()
  }
  photoChanged(permissionChanged = false) {
    if (!this.photos && !permissionChanged) return
    this.albums++
    if (this.copies)
      void this.copies.invalidateAlbums().catch(() => this.update('相册代管撤销失败，请到书架代管中核对。'))
    for (const p of this.peers.values()) {
      if (p.photosSeen && p.link.features.includes('visit/1')) p.link.send(visit('albumChanged'))
    }
  }
  async credential() {
    const { key, islandId } = this.me
    return JSON.stringify({
      ...head('member'),
      key,
      islandId,
      signature: await sign(this.me, [protocol, worldId, 'member', key, islandId]),
    })
  }
  async addMember(input: string) {
    if (this.certified) throw new Error('受邀世界只接受已见证的成员记录')
    const m = parse(input, 2048)
    if (
      !matches(m, 'member', 'key islandId signature') ||
      !safeId(m.islandId) ||
      !sized(m.key, 32) ||
      !sized(m.signature, 64) ||
      !(await verify(m.key, [protocol, worldId, 'member', m.key, m.islandId], m.signature))
    )
      throw new Error('无法核对成员凭证')
    await this.chart.confirm({ islandId: m.islandId, key: m.key })
    await this.remember()
    this.update('已登记测试组成员')
  }
  compatible(m: Member) {
    if (m.islandId === this.me.islandId || m.key === this.me.key) return false
    if (this.certified && this.chart.members.get(m.islandId)?.key !== m.key) return false
    for (const item of this.chart.members.values())
      if ((item.islandId === m.islandId) !== (item.key === m.key)) return false
    return true
  }
  create(source: 'file' | 'community' | 'find' = 'file', stun = false, turn?: TurnAccess) {
    if (this.mode === 'closed') throw new Error('请先打开云港')
    if (source !== 'community' && this.relay.contact.current) throw new Error('请先结束正在进行的中继联系。')
    if (source !== 'find' && this.finder.current) throw new Error('请先处理好友的连接申请。')
    if (this.pending) throw new Error('请先完成或取消本次连接')
    const method = source === 'find' ? (this.finder.room?.scope === 'local' ? 'local' : 'public') : source
    if (turn && source !== 'find') throw new Error('该入口不使用 TURN。')
    const probe = method === 'public' && stun && !turn
    const link = new Direct(
      this.me,
      {
        trace: this.metrics.begin(source === 'file' ? 'file' : 'signal', method, probe),
        reconnect: source === 'find' && !!this.finder.room?.reconnect,
        canResume: (d) => this.finder.canResume(d),
        change: this.update,
        authenticated: (d) => this.connected(d),
        receive: (d, m) => this.receive(d, m),
        closed: (d, message) => {
          this.relay.contact.directEnded(d, message)
          this.finder.directEnded(d, message)
          if (this.pending === d) {
            this.pending = undefined
            this.output = ''
            this.candidate = undefined
          }
          const id = d.other?.islandId
          const peer = id && this.peers.get(id)
          if (peer && peer.link === d) {
            this.shop.away.delete(peer.other.key)
            clearTimeout(peer.timeout)
            peer.viewer.cancel()
            this.copies.disconnected(peer)
            this.chats.disconnect(peer)
            this.peers.delete(peer.other.islandId)
          }
          if (!this.peers.size) clearInterval(this.timer)
          this.info = message
          this.update(message)
        },
      },
      probe,
      turn,
    )
    this.pending = link
    return link
  }
  async offer() {
    const d = this.create()
    try {
      const code = await d.offer()
      if (!d.closed) this.output = code
    } catch (e) {
      d.close('无法收集直连地址')
      throw e
    }
  }
  async inspect(input: string) {
    if (this.mode === 'closed') throw new Error('云港尚未开放')
    const m = await readSignal(input, this.me).catch((error) => {
      this.metrics.rejectedFiles++
      throw error
    })
    if (this.relay.contact.current) throw new Error('请先结束正在进行的中继联系。')
    if (this.finder.current) throw new Error('请先处理好友的连接申请。')
    if (this.certified && this.chart.members.get(m.islandId)?.key !== m.key)
      throw new Error('尚无这位岛主的入会记录，请导入最新版世界记录。')
    if (this.peers.has(m.islandId)) throw new Error('已与这座岛连接')
    if (m.type === 'answer' && this.pending?.ticket !== m.ticket) throw new Error('没有与这份应答配对的提议')
    if (m.type === 'offer' && this.pending) throw new Error('请先取消本机的连接提议')
    for (const known of this.chart.members.values())
      if ((known.islandId === m.islandId) !== (known.key === m.key))
        throw new Error('岛主公钥和登记记录不一致')
    this.candidate = m
  }
  async confirm() {
    const m = this.candidate
    if (!m) throw new Error('请先核对连接文件')
    const d = m.type === 'offer' ? this.create() : this.pending
    if (!d) throw new Error('本次提议已失效')
    this.candidate = undefined
    this.output = ''
    try {
      const output = await d.connect(m)
      if (!d.active && !d.closed) this.output = output
    } catch (e) {
      d.close('连接未成功，请重新交换文件')
      throw e
    }
  }
  private async connected(d: Direct) {
    const other = d.other!
    if (this.certified && this.chart.members.get(other.islandId)?.key !== other.key)
      return d.close('此账号未在本世界生效')
    if (d !== this.pending || this.peers.has(other.islandId) || this.mode === 'closed')
      return d.close('重复或已取消的连接')
    await this.chart.confirm(other)
    const viewer = new Viewer(this.me, d, () => this.update())
    await viewer.load()
    if (d.closed) return
    const peer: Peer = {
      link: d,
      other,
      seen: new Set(),
      request: false,
      hosting: false,
      visiting: 'none',
      assembly: new Assembly(),
      viewer,
      sending: Promise.resolve(),
      hostToken: 0,
      photosSeen: false,
      timeout: 0,
    }
    this.peers.set(other.islandId, peer)
    this.pending = undefined
    this.relay.contact.directEnded(d)
    this.finder.directEnded(d)
    this.output = ''
    this.info = '身份核验完成 · 可以申请登岛'
    if (this.peers.size === 1)
      this.timer = window.setInterval(() => {
        const active = [...this.peers.values()]
        const pick = active[Math.floor(Math.random() * active.length)]
        if (pick) this.forward(pick, 3)
      }, 300000)
    await this.remember()
    await this.introduce(peer)
    this.relay.connected(peer)
    this.forward(peer, 5)
    await this.copies.connected(peer)
    this.jade.connected(peer)
    await this.shop.serialize(() => this.shop.connected(peer))
    this.chats.connected(peer)
    this.update(this.info)
  }
  async ownCard() {
    const name = this.island.name
    const rev = await revision('card:' + this.me.key, [name, services])
    return makeCard(this.me, name, rev)
  }
  async acceptCard(card: Card) {
    const status = await this.chart.accept(card)
    if (status !== 'duplicate' && status !== 'stale' && status !== 'invalid') await this.remember()
    return status
  }
  private async introduce(p: Peer) {
    if (this.mode !== 'open') return
    const card = await this.ownCard()
    if (this.mode === 'open' && this.island.name === card.name) p.link.send(card)
  }
  private forward(p: Peer, limit: number) {
    if (this.shop.watching) return
    for (const card of this.chart.sample([p.other.islandId, this.me.islandId], p.seen, limit))
      p.link.send(card)
    this.relay.forward(p, limit)
  }
  change() {
    if (!this.me) return
    const name = this.island.name
    const view = JSON.stringify(project(this.island))
    const renamed = name !== this.lastName
    const refresh = view !== this.lastView
    this.lastName = name
    this.lastView = view
    if (!renamed && !refresh) return
    this.publishing = this.publishing
      .then(async () => {
        if (refresh) await this.copies.invalidateAll()
        for (const peer of this.peers.values()) {
          if (renamed) await this.introduce(peer)
          if (refresh && peer.hosting) this.sendEdition(peer)
        }
      })
      .catch(() => this.update('公开内容同步失败，请重新申请登岛'))
  }
  private sendEdition(peer: Peer) {
    const token = peer.hostToken
    peer.sending = peer.sending
      .then(async () => {
        if (!peer.hosting || token !== peer.hostToken) return
        const v = project(this.island)
        const seq = await revision('edition:' + this.me.key, v)
        const m = await publish(this.me, v, seq)
        for (const part of chunks(m)) {
          if (!(await peer.link.drain()) || !peer.hosting || token !== peer.hostToken) return
          if (!peer.link.send(part)) return
        }
        peer.lastSent = m
      })
      .catch(() => {
        this.admit(peer, false)
        this.update('发送失败，请检查公开书架大小和存储空间。')
      })
  }
  request(p: Peer) {
    if (p.visiting !== 'none' || !p.link.features.includes('visit/1') || !p.link.features.includes('library'))
      return
    p.visiting = 'waiting'
    p.link.send(visit('request'))
    p.timeout = window.setTimeout(() => {
      if (p.visiting === 'waiting') {
        this.leave(p)
        this.update('等待岛主回应超时')
      }
    }, 90000)
    this.update()
  }
  admit(p: Peer, yes: boolean) {
    if (!p.request && !p.hosting) return
    p.request = false
    p.hosting = yes && this.mode !== 'closed'
    p.hostToken++
    if (p.hosting) {
      p.visitor = { x: 448, y: 610, name: this.name(p.other.islandId) }
      this.sendEdition(p)
    } else {
      p.visitor = undefined
      p.lastSent = undefined
      p.link.send(visit('denied'))
    }
    this.update()
  }
  leave(p: Peer, notify = true) {
    clearTimeout(p.timeout)
    p.visiting = 'none'
    p.edition = undefined
    p.assembly = new Assembly()
    if (notify) p.link.send(visit('leave'))
    this.update()
  }
  move(p: Peer, x: number, y: number) {
    if (p.visiting === 'granted') p.link.send({ ...visit('move'), x, y })
  }
  private async receive(d: Direct, m: Data) {
    const p = this.peers.get(d.other!.islandId)
    if (!p || p.link !== d || this.mode === 'closed' || this.island.duty?.pending) return
    if (m.type === 'shop/1' && d.features.includes('shop/1'))
      return this.shop.serialize(() => this.shop.handle(p, m))
    if (this.shop.watching) {
      if (m.type === 'visit/1' && m.op === 'request') d.send(visit('denied'))
      return
    }
    if (m.type === 'card') {
      if (m.islandId === this.me.islandId) return
      const status = await this.acceptCard(m as Card)
      this.metrics.cards[status]++
      if (status === 'invalid') return
      p.seen.add((m as Card).signature)
      if (status === 'duplicate' || status === 'stale') return
      this.update(status === 'conflict' ? '名片版本冲突，已暂停转发' : undefined)
      return
    }
    if (!d.features.includes(String(m.type))) return
    if (m.type === 'relay/1') {
      const result = await this.relay.receive(m)
      if (result) p.seen.add((m as { signature: string }).signature)
      return
    }
    if (m.type === 'chat/1' || m.type === 'group/1')
      return this.chats.serialize(() => this.chats.receive(p, m))
    if (m.type === 'jade/1') return this.jade.receive(p, m)
    if (m.type === 'receipt/1') return this.receipts.receive(p.other.key, m)
    if (m.type === 'copy/1') return this.copies.handle(p, m)
    if (m.type === 'gallery/1') return this.copies.gallery(p, m)
    if (m.type === 'postcard/1') {
      if (m.op === 'get' || m.op === 'list') {
        const version = this.albums
        p.photosSeen = true
        await servePhotos(
          this.me,
          d,
          m,
          () => this.photos && this.mode !== 'closed' && version === this.albums,
        )
      } else await p.viewer.receive(m)
      return
    }
    if (m.type !== 'visit/1') return
    if (m.op === 'albumChanged' && matches(m, 'visit/1', 'op') && d.features.includes('postcard/1')) {
      if (p.viewer.cache || p.viewer.waiting) {
        p.viewer.cancel()
        p.viewer.list()
      }
      return
    }
    if (!d.features.includes('library')) return
    if (m.op === 'move' && p.hosting && p.visitor && matches(m, 'visit/1', 'op x y')) {
      if (
        Number.isInteger(m.x) &&
        Number.isInteger(m.y) &&
        Number(m.x) >= 100 &&
        Number(m.x) <= 1560 &&
        Number(m.y) >= 240 &&
        Number(m.y) <= 700
      ) {
        walk(p.visitor, Number(m.x), Number(m.y))
      }
      return
    }
    if (m.op === 'part' && p.visiting !== 'none') {
      const result = p.assembly.receive(m)
      if (!result) return
      if (!(await checkEdition(result, p.other))) throw new Error('公开书架验签失败')
      if (!(await rememberEdition(this.me.key + ':' + p.other.key, result.seq, result.signature)))
        throw new Error('旧版或冲突的公开书架')
      await this.copies.invalidateEdition(result)
      if (!d.active || !p.link.active || !this.peers.has(p.other.islandId) || !this.isVisiting(p)) return
      if (refreshCollections(this.island, result)) {
        this.save()
        this.change()
      }
      clearTimeout(p.timeout)
      const first = p.visiting === 'waiting'
      p.visiting = 'granted'
      p.edition = result
      this.update(first ? '获准登岛 · 只读访问' : '岛主更新了公开书架')
      return
    }
    if (!matches(m, 'visit/1', 'op')) return
    if (m.op === 'request') {
      if (p.hosting) this.sendEdition(p)
      else if (!p.request) {
        p.request = true
        this.update(this.name(p.other.islandId) + ' 申请登岛，前往云港处理')
      }
    } else if (m.op === 'leave') {
      p.request = false
      p.hosting = false
      p.lastSent = undefined
      p.hostToken++
      p.visitor = undefined
      this.update()
    } else if (m.op === 'denied') {
      this.leave(p, false)
      this.update('对方未开放登岛，或已结束本次接待。')
    }
  }
  private isVisiting(p: Peer) {
    return p.visiting !== 'none'
  }
  watch(yes: boolean) {
    if (yes) {
      if (
        this.pending ||
        this.candidate ||
        this.relay.contact.current ||
        this.finder.current ||
        this.chats.dms.size ||
        [...this.peers.values()].some(
          (p) => p.request || p.hosting || p.visiting !== 'none' || !p.link.features.includes('shop/1'),
        )
      )
        throw new Error('请先结束私聊、登岛、连接协商和与旧版玩家的直连。')
      if (!this.shop.stall?.open || !this.shop.clients.length)
        throw new Error('请先开店，并与领印人建立连接。')
      this.relay.shutdown('岛主暂离')
      this.finder.stop()
    }
    this.shop.presence(yes)
    if (!yes)
      for (const p of this.peers.values()) {
        this.jade.connected(p)
        void this.shop
          .serialize(() => this.shop.connected(p))
          .catch(() => this.update('请重新核对面包铺库存。'))
      }
    this.update()
  }
  shutdown(final = true) {
    this.finder?.stop()
    this.relay?.shutdown('云港已关闭', final)
    this.candidate = undefined
    this.pending?.close()
    for (const p of this.peers.values()) p.link.close()
    clearInterval(this.timer)
  }
}
