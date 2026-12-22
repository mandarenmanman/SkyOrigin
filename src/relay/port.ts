import type { Harbor, Listener, Peer } from '../net/harbor.ts'
import { exact, nonce, parse, positive, worldId, type Data, type Card } from '../net/protocol.ts'
import { readRecord, revision, saveRecord } from '../net/vault.ts'
import {
  available,
  checkEntry,
  Directory,
  issueEntry,
  nowSeconds,
  scope,
  uniqueNodes,
  validNode,
  type Bundle,
  type Entry,
  type NodeInfo,
} from './entry.ts'
import { Session } from './session.ts'
import { Contact } from './contact.ts'
import type { Knock } from './wire.ts'

type Registration = {
  node: NodeInfo
  auto: boolean
  status: string
  session?: Session
  until: number
  timer?: number
  watchdog?: number
}
type Config = {
  enabled: boolean
  favorites: { node: NodeInfo; auto: boolean }[]
  entries: Entry[]
  issued: Bundle[]
}
export class RelayPort {
  h: Harbor
  update: Listener
  enabled = false
  directory = new Directory()
  nodes = new Map<string, Registration>()
  issued = new Map<string, Bundle>()
  // A shared permit covers specific live registrations. Losing one endpoint must
  // neither disable its siblings nor authorize a later connection at the same URL.
  private shared = new Map<string, Set<Session>>()
  contact: Contact
  private storage: string
  private optIn: string
  private stopped = false
  private publishing = false
  constructor(h: Harbor, update: Listener) {
    this.h = h
    this.update = update
    this.contact = new Contact(this)
    this.storage = 'relays:' + h.me.key
    this.optIn = 'skyorigin.relay.pq1.' + worldId + '.' + h.me.key
  }
  get allowed() {
    return this.enabled && !this.stopped && this.h.mode !== 'closed'
  }
  isShared(e: Entry) {
    return (
      available(e) &&
      [...(this.shared.get(e.signature) ?? [])].some((s) => s.active && this.active(s.node.id))
    )
  }
  async load() {
    const cfg = await readRecord<Config>(this.storage)
    if (!cfg) return
    this.enabled =
      cfg.enabled === true && localStorage.getItem(this.optIn) === 'on' && this.h.mode !== 'closed'
    for (const { node, auto } of cfg.favorites) {
      if (validNode(node) && this.nodes.size < 8)
        this.nodes.set(node.id, { node, auto: this.enabled && auto === true, status: '未连接', until: 0 })
    }
    for (const e of cfg.entries) await this.receive(e, false)
    for (const b of cfg.issued) {
      if (await checkEntry(b.entry, this.h.me, b.entry.audience, b.card ?? undefined))
        this.issued.set(b.entry.audience, b)
    }
    if (this.allowed) for (const r of this.nodes.values()) if (r.auto) this.listen(r.node.id)
  }
  private save() {
    return saveRecord<Config>(this.storage, {
      enabled: this.enabled,
      favorites: [...this.nodes.values()].map(({ node, auto }) => ({ node, auto })),
      entries: [...this.directory.entries.values(), ...this.directory.conflicts.values()],
      issued: [...this.issued.values()],
    })
  }
  async enable(yes: boolean) {
    if (yes && this.h.mode === 'closed') throw new Error('请先在接待方式中打开云港。')
    // A reload can interrupt IndexedDB writes. Disabling must take effect synchronously.
    if (yes) {
      localStorage.setItem(this.optIn, 'on')
      this.enabled = true
    } else {
      this.enabled = false
      this.shutdown('已关闭社区信令')
      for (const r of this.nodes.values()) r.auto = false
      localStorage.removeItem(this.optIn)
      await this.withdrawAll()
    }
    await this.save()
    this.update()
  }
  storageChanged(event: StorageEvent) {
    if (!this.enabled || (event.key !== this.optIn && event.key !== null) || event.newValue === 'on') return
    this.enabled = false
    this.shutdown('另一窗口已关闭中继')
    for (const r of this.nodes.values()) r.auto = false
    this.update('另一窗口已关闭中继，当前已停止登记。')
  }
  async restrict(closed: boolean) {
    if (closed) return this.enable(false)
    const pub = this.issued.get('public')?.entry
    if (!pub?.relays.length) return
    for (const n of pub.relays) this.disconnect(n.id, '已停止公开登记')
    await this.withdrawAll((n) => pub.relays.some((item) => n.id === item.id))
  }
  async favorite(node: NodeInfo) {
    if (!validNode(node)) throw new Error('请填写完整的 WSS 地址和中继指纹。')
    const existing = this.nodes.get(node.id)
    if (existing?.node.url === node.url) return
    if (!uniqueNodes([...this.nodes.values()].map((r) => r.node).concat(node)))
      throw new Error('地址或身份已收藏，最多收藏八个节点。')
    this.nodes.set(node.id, { node, auto: false, status: '未连接', until: 0 })
    await this.save()
  }
  async automatic(id: string) {
    const r = this.nodes.get(id)
    if (!r || !this.allowed) throw new Error('请先允许中继。')
    r.auto = !r.auto
    await this.save()
  }
  listen(id: string) {
    const r = this.nodes.get(id)
    if (!r || !this.allowed) throw new Error('请先允许中继并核对节点。')
    if (r.session) return
    r.status = '核对中继身份中'
    r.session = new Session(
      r.node,
      this.h.me,
      {
        ready: (s) => this.register(r, s),
        message: async (s, m) => {
          if (r.session !== s) return
          if (m.op === 'listening' && exact(m, 'op until') && positive(m.until)) {
            const ttl = m.until - nowSeconds()
            if (ttl <= 0 || ttl > s.ttl + 60) return s.fail('登记时钟差异过大')
            clearTimeout(r.watchdog)
            clearTimeout(r.timer)
            r.until = m.until
            r.status = '已登记'
            r.timer = window.setTimeout(() => this.register(r, s), Math.min(s.ttl, ttl) * 650)
            this.update()
          } else if (m.op === 'expired') s.fail('登记已到期')
          else await this.contact.receive(s, m)
        },
        failed: (s, why) => {
          if (r.session !== s) return
          this.disconnect(id, '不可用 · ' + why)
          this.update(why)
        },
      },
      this.h.metrics,
    )
    this.update()
  }
  private register(r: Registration, s: Session) {
    if (r.session !== s || !this.allowed) return
    if (!s.send({ op: 'listen' })) return
    r.watchdog = window.setTimeout(() => s.fail('节点未确认登记'), 8000)
  }
  active(id: string) {
    const r = this.nodes.get(id)
    return !!(this.allowed && r?.session?.active && r.until > nowSeconds())
  }
  private disconnect(id: string, why: string) {
    const r = this.nodes.get(id)
    if (!r) return
    clearTimeout(r.timer)
    clearTimeout(r.watchdog)
    if (r.session) {
      for (const group of this.shared.values()) group.delete(r.session)
      this.contact.failed(r.session, why)
      if (r.session?.active) r.session.send({ op: 'stop' })
      r.session?.close()
    }
    r.session = undefined
    r.until = 0
    r.status = why
  }
  async stop(id: string, remove = false) {
    this.disconnect(id, '登记已取消')
    const r = this.nodes.get(id)
    if (r) r.auto = false
    if (remove) this.nodes.delete(id)
    await this.withdrawAll((n) => n.id === id)
    await this.save()
  }
  shutdown(reason = '登记已结束', final = false) {
    this.stopped = final
    this.contact.cancel(reason)
    for (const id of this.nodes.keys()) this.disconnect(id, reason)
  }
  private async withdrawAll(include: (n: NodeInfo) => boolean = () => true) {
    for (const { entry: e } of this.issued.values())
      if (e.relays.some(include)) await this.withdraw(e.audience)
  }
  private async sign(audience: string, relays: NodeInfo[], expiresAt: number, card: Card | null) {
    const me = this.h.me
    const seq = await revision('entry:' + scope({ owner: me.key, audience }), nonce())
    const entry = await issueEntry(me, audience, seq, expiresAt, relays)
    return { entry, card }
  }
  private async announce(b: Bundle) {
    const { entry: e, card } = b
    const old = this.issued.get(e.audience)
    if (old && old.entry.seq >= e.seq) throw new Error('入口已有新版本。')
    if (old) this.shared.delete(old.entry.signature)
    this.issued.set(e.audience, b)
    if (available(e))
      this.shared.set(e.signature, new Set(e.relays.map((n) => this.nodes.get(n.id)!.session!)))
    const c = this.contact.current
    if (c?.host && c.entry.audience === e.audience) this.contact.cancel('分享范围已更改。')
    await this.save()
    if (this.issued.get(e.audience) !== b || (e.relays.length && !this.isShared(e))) return
    for (const p of this.h.peers.values()) {
      if (!p.link.features.includes('relay/1')) continue
      if (e.audience === 'public') {
        if (e.relays.length && card) p.link.send(card)
        p.link.send(e)
      } else if (p.other.key === e.audience) p.link.send(e)
    }
    this.update()
  }
  preview(audience: string, ids: string[]) {
    if (!this.allowed) throw new Error('中继未启用')
    const { me, mode, chart } = this.h
    if (
      audience === 'public'
        ? mode !== 'open'
        : me.key === audience || ![...chart.members.values()].some((m) => m.key === audience)
    )
      throw new Error('仅限已登记的指定成员，公开入口需先在接待方式中设为公开。')
    const list = [...this.nodes.values()].filter((r) => ids.includes(r.node.id))
    if (!list.length || list.some((r) => !this.active(r.node.id))) throw new Error('请勾选仍在登记的节点。')
    return {
      audience,
      relays: list.map((r) => r.node),
      expiresAt: Math.min(nowSeconds() + 900, ...list.map((r) => r.until)),
    }
  }
  async share(plan: ReturnType<RelayPort['preview']>) {
    if (this.publishing) throw new Error('正在签发入口')
    this.publishing = true
    try {
      const { audience, relays, expiresAt } = plan
      const card = audience === 'public' ? await this.h.ownCard() : null
      const b = await this.sign(audience, relays, expiresAt, card)
      const current = this.preview(
        audience,
        relays.map((n) => n.id),
      )
      if (
        expiresAt <= nowSeconds() ||
        current.expiresAt < expiresAt ||
        JSON.stringify(current.relays) !== JSON.stringify(relays)
      )
        throw new Error('登记已变化，请重新选择。')
      await this.announce(b)
    } finally {
      this.publishing = false
    }
  }
  async withdraw(audience: string) {
    const old = this.issued.get(audience)
    if (!old?.entry.relays.length) return
    this.shared.delete(old.entry.signature)
    await this.announce(await this.sign(audience, [], nowSeconds() + 1800, old.card))
  }
  permit(s: Session, k: Knock) {
    const { h } = this
    if (
      h.logbook.blocked.has(k.from) ||
      !this.active(k.node) ||
      this.nodes.get(k.node)?.session !== s ||
      h.chart.members.get(k.islandId)?.key !== k.from
    )
      return
    for (const who of [k.from, 'public']) {
      if (who === 'public' && h.mode !== 'open') continue
      const e = this.issued.get(who)?.entry
      if (
        available(e) &&
        this.shared.get(e.signature)?.has(s) &&
        e.signature === k.permit &&
        e.relays.some((n) => n.id === k.node)
      )
        return e
    }
  }
  canUse(e: Entry) {
    return (
      this.allowed &&
      !this.h.logbook.blocked.has(e.owner) &&
      available(e) &&
      this.h.chart.members.get(e.islandId)?.key === e.owner &&
      (e.audience !== 'public' || !this.h.chart.conflicts.has(e.islandId)) &&
      this.directory.latest(e.owner, e.audience) === e
    )
  }
  async import(raw: string) {
    const data = parse(raw, 24576)
    if (!exact(data, 'card entry') || !data.entry || typeof data.entry !== 'object')
      throw new Error('请使用完整入口文件。')
    const { entry: e, card } = data as Bundle
    const m = this.h.chart.members.get(e.islandId)
    if (!m || m.key === this.h.me.key) throw new Error('请先核对对方的成员凭证。')
    if (
      !(await checkEntry(e, m, this.h.me.key, card ?? undefined)) ||
      (e.audience !== 'public' && card !== null)
    )
      throw new Error('入口签名、世界、名片或分享范围不符。')
    if (card) await this.h.acceptCard(card)
    const result = await this.receive(e, true)
    if (!result) throw new Error('入口无法核验。')
    return result
  }
  async receive(m: Data, notify = true) {
    const { h } = this,
      e = m as Entry
    const member = h.chart.members.get(e.islandId)
    if (
      !member ||
      member.key === h.me.key ||
      h.logbook.blocked.has(member.key) ||
      !(await checkEntry(e, member, h.me.key, h.chart.cards.get(e.islandId)))
    )
      return
    const result = this.directory.merge(e)
    if (notify && result !== 'old' && result !== 'duplicate') {
      const c = this.contact.current
      if (c && !c.host && !this.canUse(c.entry)) this.contact.cancel('此入口已被替换或撤回。')
      await this.save()
      this.update(result === 'conflict' ? '入口版本冲突，已暂停使用。' : undefined)
    }
    return result
  }
  connected(p: Peer) {
    if (!this.allowed || !p.link.features.includes('relay/1')) return
    for (const who of ['public', p.other.key]) {
      const e = this.issued.get(who)?.entry
      if (
        e &&
        e.expiresAt > nowSeconds() &&
        (!e.relays.length || this.isShared(e)) &&
        (who !== 'public' || this.h.mode === 'open')
      )
        p.link.send(e)
    }
  }
  forward(p: Peer, limit: number) {
    if (!this.allowed || !p.link.features.includes('relay/1')) return
    for (const card of this.h.chart.cards.values()) {
      if (
        card.owner === p.other.key ||
        this.h.logbook.blocked.has(card.owner) ||
        this.h.chart.conflicts.has(card.islandId) ||
        !p.seen.has(card.signature)
      )
        continue
      const e = this.directory.broadcast(card.owner)
      if (!e || p.seen.has(e.signature)) continue
      if (p.link.send(e)) p.seen.add(e.signature)
      if (--limit === 0) break
    }
  }
}
