import { type Island } from '../state.ts'
import { type Identity, type Member } from '../net/protocol.ts'
import type { Peer } from '../net/harbor.ts'
import {
  Inbox,
  extend,
  incomingEntry,
  inspectChain,
  issue,
  numberOf,
  packets,
  type Op,
  type RecordEntry,
  type Chain,
} from './proof.ts'

type OnUpdate = (message?: string) => void
export class JadeDesk {
  private island: Island
  private me: Identity
  private members: Map<string, Member>
  private peers: Map<string, Peer>
  private save: () => boolean
  private update: OnUpdate
  private inboxes = new WeakMap<Peer, Inbox>()
  private queue = Promise.resolve()
  private writes = new WeakMap<Peer, Promise<void>>()
  valid = new Set<string>()
  constructor(
    island: Island,
    me: Identity,
    members: Map<string, Member>,
    peers: Map<string, Peer>,
    save: () => boolean,
    update: OnUpdate,
  ) {
    this.island = island
    this.me = me
    this.peers = peers
    this.members = members
    this.save = save
    this.update = update
  }
  async load() {
    for (const [id, record] of Object.entries(this.island.wallet ?? {})) {
      try {
        const proof = await inspectChain(record.chain)
        if (
          numberOf(record.chain) !== id ||
          !record.chain.steps.some((s) => s.from === this.me.key || s.to === this.me.key)
        )
          continue
        if (record.conflict) await inspectChain(record.conflict)
        if (proof) this.valid.add(id)
      } catch {
        /* Quarantine invalid rows, keep the rest of the island usable. */
      }
    }
  }
  private serialize(fn: () => Promise<void>) {
    const result = this.queue.then(fn)
    this.queue = result.catch(() => {})
    return result
  }
  private eligible(key: string) {
    return [...this.members.values()].some((m) => m.key === key)
  }
  get(id: string) {
    return this.valid.has(id) ? this.island.wallet?.[id] : undefined
  }
  private store(entry: RecordEntry, delta = 0) {
    if (this.island.duty?.pending) throw new Error('请先核对管家来信再办理玉牌。')
    packets(entry.chain)
    const id = numberOf(entry.chain)
    const before = this.island.wallet
    const count = this.island.stock.bread
    if (!Number.isSafeInteger(count + delta) || count + delta < 0) throw new Error('库存不足，尚未交付。')
    this.island.stock.bread += delta
    this.island.wallet = { ...before, [id]: entry }
    if (!this.save()) {
      this.island.wallet = before
      this.island.stock.bread = count
      throw new Error('无法保存玉牌，未发出本次记录')
    }
    this.valid.add(id)
  }
  private transmit(c: Chain, only?: Peer) {
    const last = c.steps.at(-1)!
    if (last.from !== this.me.key) return
    const p = only ?? [...this.peers.values()].find((p) => p.other.key === last.to)
    if (!p?.link.active || p.other.key !== last.to || !p.link.features.includes('jade/1')) return
    const queued = (this.writes.get(p) ?? Promise.resolve()).then(async () => {
      if (this.get(numberOf(c))?.conflict) return
      for (const packet of packets(c)) {
        if (!(await p.link.drain()) || !p.link.send(packet)) return
      }
    })
    this.writes.set(
      p,
      queued.catch(() => this.update('玉牌仍保存在本机，请稍后重试。')),
    )
  }
  connected(p: Peer) {
    if (!p.link.features.includes('jade/1')) return
    for (const id of this.valid) {
      const entry = this.get(id)!
      if (!entry.conflict) this.transmit(entry.chain, p)
    }
  }
  resend(id: string) {
    const entry = this.get(id)
    if (entry && !entry.conflict) this.transmit(entry.chain)
  }
  async give(to: string, text: string, amount: number) {
    let id = ''
    await this.serialize(async () => {
      if (!this.eligible(to) || !text.trim() || !Number.isInteger(amount) || amount < 0 || amount > 99)
        throw new Error('请核对收牌人、承诺和数量。')
      const chain = await issue(this.me, to, text, amount)
      id = numberOf(chain)
      if (this.island.wallet?.[id]) throw new Error('签发编号重复，请重试。')
      this.store({ chain })
      this.transmit(chain)
    })
    return id
  }
  async step(id: string, op: Op, text = '', target = '') {
    return this.serialize(async () => {
      const current = this.get(id)
      if (!current || current.conflict) throw new Error('玉牌已暂停办理。')
      if (op === 'pass' && !this.eligible(target)) throw new Error('请选择已核对身份的受让人。')
      const chain = await extend(current.chain, this.me, op, text, target)
      this.store({ chain }, -chain.steps.at(-1)!.amount)
      this.transmit(chain)
    })
  }
  async receive(p: Peer, m: unknown) {
    const inbox = this.inboxes.get(p) ?? new Inbox()
    this.inboxes.set(p, inbox)
    const next = inbox.add(m)
    if (!next) return
    await this.serialize(async () => {
      const id = numberOf(next)
      const old = this.get(id)
      if (!old && this.island.wallet?.[id]) return
      if (!this.eligible(next.issuer)) return
      const { entry, credit } = await incomingEntry(old, next, this.me, p.other.key)
      if (entry === old) return
      this.store(entry, credit)
      if (entry.conflict) this.update('玉牌凭证存在冲突，已保留双方原件并暂停交付。')
      else {
        this.transmit(entry.chain)
        this.update('收到新的玉牌记录，可在云港查看。')
      }
    })
  }
}
