import { signatureOK } from './identity.ts'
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
import { Postbox } from '../port/post.ts'
import { Exchange } from '../trade/exchange.ts'
import { Breakwater, label } from '../port/content.ts'
import { Logbook, type Arrival } from '../port/log.ts'
import { Introductions } from '../discovery/passage.ts'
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
  askedProfile?: boolean
  source?: { islandId: string; key: string }
  photosSeen: boolean
  timeout: number
}
export type Listener = (message?: string) => void
export class Harbor {
  me!: Identity
  certified?: { me: Identity; members: Member[]; name: string }
  chart = new Chart()
  flood = new Breakwater()
  logbook: Logbook
  introductions!: Introductions
  inviteSlots: { key: string; islandId: string; slot: number; active: boolean }[] = []
  inviter?: Member
  private news = 0
  copies!: Copies
  jade!: JadeDesk
  receipts!: Receipts
  chats!: Chats
  relay!: RelayPort
  finder!: Finder
  trade!: Exchange
  post!: Postbox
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
    this.logbook = new Logbook(update)
    this.update = update
    this.save = save
  }
  async load() {
    const me = this.certified?.me ?? (await identity(this.island.id))
    if (this.certified) for (const member of this.certified.members) this.chart.register(member)
    this.storage = worldId + ':chart:' + me.key
    this.chart.register(me)
    await this.logbook.load(me)
    if (this.inviter) this.logbook.see(this.inviter, 'invite', undefined, false)
    for (const m of this.inviteSlots) if (m.active) this.logbook.see(m, 'invite', undefined, false)
    const config = await readRecord<Settings>(this.storage)
    if (config) {
      this.mode = ['open', 'quiet', 'closed'].includes(config.mode) ? config.mode : 'quiet'
      this.photos = config.photos === true
      if (!this.certified) for (const member of config.members) this.chart.register(member)
      for (const card of [...config.cards, ...config.conflicts, ...config.pending]) {
        if (this.logbook.blocked.has(card.owner) || card.owner === me.key || card.islandId === me.islandId)
          continue
        const status = await this.chart.accept(card)
        if (status === 'accepted' || status === 'missing')
          this.logbook.card(card, undefined, 'charted', false)
      }
    }
    if (!this.certified)
      for (const m of this.chart.members.values())
        if (m.key !== me.key) this.logbook.see(m, 'registered', undefined, false)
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
      (key) => this.logbook.blocked.has(key),
      (key, hash) => this.logbook.media(key, hash) === 'visible',
    )
    await this.copies.load()
    await this.copies.reconcile()
    for (const lease of this.copies.incoming.values())
      if (lease.edition && !this.logbook.blocked.has(lease.keeper))
        this.logbook.see({ key: lease.owner, islandId: lease.islandId }, 'copy', lease.keeper, false)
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
    this.post = new Postbox(
      me,
      (key) =>
        !this.logbook.blocked.has(key) &&
        key !== me.key &&
        [...this.chart.members.values()].some((m) => m.key === key),
      (key) =>
        this.logbook.post === 'known' || (this.logbook.post === 'friends' && this.logbook.isFriend(key)),
      (key) => this.byKey(key),
      this.update,
    )
    await this.post.load()
    this.trade = new Exchange(this, this.island, this.save, this.update)
    await this.trade.audit()
    if (!this.trade.error)
      for (const l of this.trade.book.lines) this.logbook.see(l.buyer, 'commerce', undefined, false)
    this.introductions = new Introductions(this, this.update)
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
    if (id === this.me?.islandId) return this.island.name
    const key = this.chart.members.get(id)?.key
    if (key && this.logbook.blocked.has(key)) return '已屏蔽岛主'
    const name = p?.edition?.name ?? this.chart.cards.get(id)?.name
    return name ? label(name, this.logbook.policy, '隐名岛 ' + id.slice(0, 5)) : '岛主 ' + id.slice(0, 6)
  }
  async setMode(mode: Mode) {
    const previous = this.mode
    this.mode = mode
    if (mode !== 'open') this.introductions.clear()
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
    const m = parse(input, 12288)
    if (
      !matches(m, 'member', 'key islandId signature') ||
      !safeId(m.islandId) ||
      !sized(m.key, 32) ||
      !signatureOK(m.signature) ||
      !(await verify(m.key, [protocol, worldId, 'member', m.key, m.islandId], m.signature))
    )
      throw new Error('无法核对成员凭证')
    if (this.logbook.blocked.has(m.key)) throw Error('已屏蔽这位岛主。')
    await this.chart.confirm({ islandId: m.islandId, key: m.key })
    const card = this.chart.cards.get(m.islandId)
    if (card) this.logbook.card(card)
    else if (m.key !== this.me.key)
      this.logbook.see({ key: m.key, islandId: m.islandId }, 'registered', undefined, false)
    await this.logbook.persist()
    await this.remember()
    this.update('已登记测试组成员')
  }
  byKey(key: string) {
    return [...this.peers.values()].find((p) => p.other.key === key)
  }
  async block(key: string) {
    if (key === this.me.key || !sized(key, 32)) throw Error('无法屏蔽此身份。')
    const saveBlock = this.logbook.block(key)
    const p = this.byKey(key)
    this.finder.stop()
    this.introductions.clear()
    this.relay.contact.cancel()
    if (this.candidate?.key === key) this.candidate = undefined
    if (this.pending?.other?.key === key) this.pending.close()
    if (p) {
      p.viewer.cancel()
      this.logbook.connected(p)
    }
    for (const map of [this.chart.cards, this.chart.conflicts, this.chart.pending])
      for (const [id, card] of map) if (card.owner === key) map.delete(id)
    for (const [room, lines] of this.chats.texts)
      this.chats.texts.set(
        room,
        lines.filter((m) => m.from !== key),
      )
    // Blacklist inbound frames synchronously. Let revocations go out over
    // the existing verified channel before closing it.
    try {
      const results = await Promise.allSettled([
        saveBlock,
        this.remember(),
        this.post.forget(key),
        this.copies.forget(key),
        saveRecord('album:' + this.me.key + ':' + key, undefined),
      ])
      if (results.some((r) => r.status === 'rejected'))
        throw Error('本次连接已阻止，未能完整保存屏蔽或撤销记录，请检查本机存储。')
    } finally {
      p?.link.close('已断开并屏蔽这位岛主。')
    }
    this.update('已屏蔽此身份。可在内容防护里解除。')
  }
  compatible(m: Member) {
    if (this.logbook.blocked.has(m.key)) return false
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
    const method =
      source === 'find'
        ? this.finder.room?.passage
          ? 'passage'
          : this.finder.room?.scope === 'local'
            ? 'local'
            : 'public'
        : source
    if (turn && source !== 'find') throw new Error('该入口不使用 TURN。')
    const probe = (method === 'public' || method === 'passage') && stun && !turn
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
            this.introductions.stop(peer)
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
    if (this.logbook.blocked.has(m.key)) throw Error('此身份已屏蔽。')
    if (this.peers.has(m.islandId)) throw new Error('已与这座岛连接')
    if (m.type === 'answer' && this.pending?.ticket !== m.ticket) throw new Error('没有与这份应答配对的提议')
    if (m.type === 'offer' && this.pending) throw new Error('请先取消本机的连接提议')
    for (const known of this.chart.members.values())
      if ((known.islandId === m.islandId) !== (known.key === m.key))
        throw new Error('岛主身份指纹和登记记录不一致')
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
    if (!this.compatible(other)) return d.close('身份不符或已屏蔽')
    if (this.certified && this.chart.members.get(other.islandId)?.key !== other.key)
      return d.close('此账号未在本世界生效')
    if (d !== this.pending || this.peers.has(other.islandId) || this.mode === 'closed')
      return d.close('重复或已取消的连接')
    await this.chart.confirm(other)
    const viewer = new Viewer(
      this.me,
      d,
      () => this.update(),
      undefined,
      (key, hash) => this.logbook.media(key, hash) === 'visible',
    )
    await viewer.load()
    if (d.closed || this.logbook.blocked.has(other.key)) return
    this.logbook.see(other, 'met', undefined, false)
    await this.logbook.persist()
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
    this.trade.connected(peer)
    this.logbook.connected(peer)
    this.post.connected(peer)
    this.chats.connected(peer)
    this.update(this.info)
  }
  async ownCard() {
    const name = label(this.island.name, undefined, '隐名岛')
    const rev = await revision('card:' + this.me.key, [name, services])
    return makeCard(this.me, name, rev)
  }
  async acceptCard(card: Card, via?: Member, kind: Arrival = 'entry') {
    if (
      !card ||
      card.owner === this.me.key ||
      card.islandId === this.me.islandId ||
      this.logbook.blocked.has(card.owner)
    )
      return 'invalid'
    if (
      !this.chart.members.has(card.islandId) &&
      [...this.chart.members.values()].some((m) => m.key === card.owner)
    )
      return 'invalid'
    const status = await this.chart.accept(card)
    if (this.logbook.blocked.has(card.owner)) {
      this.chart.pending.delete(card.signature)
      if (this.chart.cards.get(card.islandId)?.owner === card.owner) this.chart.cards.delete(card.islandId)
      return 'invalid'
    }
    if (status === 'accepted' || status === 'missing') {
      this.logbook.card(card, via, kind, via?.key !== card.owner)
      await this.logbook.persist()
      if (this.logbook.unread && !this.news)
        this.news = window.setTimeout(() => {
          this.news = 0
          const n = this.logbook.takeNews()
          if (n) this.update('飞艇返航 · 带回 ' + n + ' 座新岛的线索。')
        }, 850)
    }
    if (status === 'accepted' || status === 'missing' || status === 'conflict') await this.remember()
    return status
  }
  findSource(p: Peer, ref: string) {
    const line = p.edition?.recommendations.find((r) => r[0] === ref)
    if (!line || this.logbook.blocked.has(line[3]) || !p.link.features.includes('source/1'))
      throw Error('无法寻访这条出处。')
    p.source = { islandId: line[2], key: line[3] }
    p.link.send({ ...head('source/1'), op: 'ask', ref })
  }
  private async introduce(p: Peer) {
    if (this.mode !== 'open') return
    const card = await this.ownCard()
    if (this.mode === 'open' && label(this.island.name, undefined, '隐名岛') === card.name) p.link.send(card)
  }
  private forward(p: Peer, limit: number) {
    if (this.shop.watching) return
    for (const card of this.chart.sample(
      [p.other.islandId, this.me.islandId],
      p.seen,
      limit,
      (c) => !this.logbook.blocked.has(c.owner) && !this.logbook.reason(c.name),
    ))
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
      this.logbook.visit(p.other, 'host')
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
    if (
      !p ||
      p.link !== d ||
      this.mode === 'closed' ||
      this.island.duty?.pending ||
      this.logbook.blocked.has(p.other.key)
    )
      return
    if (m.type === 'shop/1' && d.features.includes('shop/1'))
      return this.shop.serialize(() => this.shop.handle(p, m))
    if (this.shop.watching) {
      if (m.type === 'visit/1' && m.op === 'request') d.send(visit('denied'))
      return
    }
    if (m.type === 'card') {
      if (m.islandId === this.me.islandId || !this.flood.allow(p.other.key, 'card')) return
      const status = await this.acceptCard(m as Card, p.other, 'card')
      this.metrics.cards[status]++
      if (status === 'invalid') return
      if (p.seen.size < 4096) p.seen.add((m as Card).signature)
      if (status === 'duplicate' || status === 'stale') return
      this.update(status === 'conflict' ? '名片版本冲突，已暂停转发' : undefined)
      return
    }
    if (!d.features.includes(String(m.type))) return
    if (m.type === 'freight/1') return this.trade.serialize(() => this.trade.receive(p, m))
    if (m.type === 'passage/1') {
      if (this.flood.allow(p.other.key, 'passage')) await this.introductions.receive(p, m)
      return
    }
    if (m.type === 'mail/1') {
      if (this.flood.allow(p.other.key, 'mail')) await this.post.receive(p, m)
      return
    }
    if (m.type === 'friend/1') {
      if (!this.flood.allow(p.other.key, 'profile')) return
      const note = await this.logbook.receive(p, m, this.mode === 'open')
      if (note) this.update(note)
      return
    }
    if (m.type === 'source/1') {
      if (!this.flood.allow(p.other.key, 'contact')) return
      if (m.op === 'ask' && matches(m, 'source/1', 'op ref') && p.hosting && safeId(m.ref)) {
        const line = p.lastSent?.recommendations.find((r) => r[0] === m.ref)
        const card = line && this.chart.cards.get(line[2])
        const share =
          card &&
          line &&
          card.owner === line[3] &&
          !this.chart.conflicts.has(card.islandId) &&
          !this.logbook.blocked.has(card.owner) &&
          !this.logbook.reason(card.name)
        if (line) p.link.send({ ...head('source/1'), op: 'source', card: share ? card : null })
      } else if (m.op === 'source' && matches(m, 'source/1', 'op card') && p.source && p.edition) {
        const card = m.card as Card
        const expected = p.source
        p.source = undefined
        if (!card || card.islandId !== expected.islandId || card.owner !== expected.key)
          return this.update('暂无可分享的名片，保留原出处。')
        const status = await this.acceptCard(card, p.other, 'page')
        if (status !== 'invalid') this.update('已在云海图标记这条出处。')
      }
      return
    }
    if (m.type === 'relay/1') {
      if (!this.flood.allow(p.other.key, 'entry')) return
      const result = await this.relay.receive(m)
      if (result && p.seen.size < 4096) p.seen.add((m as { signature: string }).signature)
      return
    }
    if (
      (m.type === 'chat/1' || m.type === 'group/1') &&
      typeof m.from === 'string' &&
      this.logbook.blocked.has(m.from)
    )
      return
    if (
      (m.type === 'chat/1' || m.type === 'group/1') &&
      ['text', 'invite'].includes(String(m.op)) &&
      !this.flood.allow(p.other.key, 'letter')
    )
      return
    if (m.type === 'chat/1' || m.type === 'group/1')
      return this.chats.serialize(() => this.chats.receive(p, m))
    if (m.type === 'jade/1') return this.jade.receive(p, m)
    if (m.type === 'receipt/1') return this.receipts.receive(p.other.key, m)
    if (m.type === 'copy/1') {
      await this.copies.handle(p, m)
      if (m.op === 'permit') {
        const lease = this.copies.available(p).find((l) => l.signature === m.signature)
        if (lease) {
          this.logbook.see({ key: lease.owner, islandId: lease.islandId }, 'copy', p.other.key)
          await this.logbook.persist()
          this.update()
        }
      }
      return
    }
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
      if (first) this.logbook.visit(p.other, 'guest')
      p.visiting = 'granted'
      p.edition = result
      this.update(first ? '获准登岛 · 只读访问' : '岛主更新了公开书架')
      return
    }
    if (!matches(m, 'visit/1', 'op')) return
    if (m.op === 'request') {
      if (!this.flood.allow(p.other.key, 'knock')) return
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
        this.trade.connected(p)
        this.post.connected(p)
        this.logbook.connected(p)
        void this.shop
          .serialize(() => this.shop.connected(p))
          .catch(() => this.update('请重新核对面包铺库存。'))
      }
    this.update()
  }
  shutdown(final = true) {
    clearTimeout(this.news)
    this.introductions?.clear()
    this.finder?.stop()
    this.relay?.shutdown('云港已关闭', final)
    this.candidate = undefined
    this.pending?.close()
    for (const p of this.peers.values()) p.link.close()
    clearInterval(this.timer)
  }
}
